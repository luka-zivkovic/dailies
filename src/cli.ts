#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { Command } from 'commander';
import { z } from 'zod';
import {
  parseSuiteConfig,
  type SuiteConfig,
} from './suite-config.js';
import { parseSingleConfig, type SingleConfig } from './config.js';
import { CONFIG_CONTRACTS, declaredContract, SUITE_CONFIG_CONTRACT, SUITE_REPORT_CONTRACT } from './contracts.js';
import { decideExitCode, EXIT_RUN_ERROR, explainReportDecision, renderMarkdown } from './report.js';
import {
  renderSuiteMarkdown,
  serializeSuiteReport,
} from './suite-report.js';
import { runShadow } from './runner.js';
import { runSuiteRelease } from './suite-runner.js';
import { initializeDailiesProject } from './init.js';
import { formatDigestSyncResult, syncInputDigest } from './digest.js';
import {
  loadSigningKey,
  loadVerificationKey,
  signDecisionRecord,
  SIGNING_KEY_ENV,
  verifyDecisionRecord,
} from './signature.js';

/** `dailies digest --check` exit status when the config does not match its input artifact. */
const EXIT_DIGEST_MISMATCH = 1;

/** `dailies verify` exit status when a report is not verified. */
const EXIT_NOT_VERIFIED = 1;

/** `reports/report.json` -> `reports/report.signature.json`. */
function defaultSignaturePath(reportPath: string): string {
  const name = basename(reportPath).replace(/\.json$/i, '');
  return join(dirname(reportPath), `${name}.signature.json`);
}

/** The installed package version, read from the package's own manifest. */
const PACKAGE_VERSION = (createRequire(import.meta.url)('../package.json') as { version: string }).version;

/** The configuration path of the current run, used only to make error hints copyable. */
let activeConfigPath: string | undefined;

/** Append the next step to errors whose fix is a known command. */
function withHint(message: string): string {
  if (/input artifact digest mismatch/.test(message)) {
    const config = activeConfigPath ?? '<config>';
    return (
      `${message}\nhint: the corpus changed since its digest was pinned. If the edit is intended, ` +
      `run \`dailies digest --config ${config}\` to re-pin it; otherwise restore the corpus.`
    );
  }
  if (/imported results digest mismatch/.test(message)) {
    const config = activeConfigPath ?? '<config>';
    return (
      `${message}\nhint: if this is the result file you mean to release on, ` +
      `run \`dailies digest --config ${config}\` to re-pin judge.digest.`
    );
  }
  return message;
}

function resolveFrom(baseDir: string, p: string): string {
  return isAbsolute(p) ? p : resolve(baseDir, p);
}

/** Load a single or suite configuration by its contract (ADR-0010). */
async function loadConfig(configPath: string): Promise<SingleConfig | SuiteConfig> {
  const absPath = resolve(configPath);
  const raw: unknown = JSON.parse(await readFile(absPath, 'utf8'));
  const contract = declaredContract(raw);
  if (typeof contract !== 'string' || !CONFIG_CONTRACTS.includes(contract)) {
    throw new Error(
      `unsupported config contract: ${contract === undefined ? 'missing' : String(contract)}; ` +
        `dailies runs ${CONFIG_CONTRACTS.join(' or ')}`,
    );
  }
  const config = contract === SUITE_CONFIG_CONTRACT ? parseSuiteConfig(raw) : parseSingleConfig(raw);
  // Paths in the config are relative to the config file's directory.
  const baseDir = dirname(absPath);
  config.inputs.path = resolveFrom(baseDir, config.inputs.path);
  config.output.dir = resolveFrom(baseDir, config.output.dir);
  if (config.contract !== SUITE_CONFIG_CONTRACT && config.judge.type === 'imported') {
    config.judge.path = resolveFrom(baseDir, config.judge.path);
  }
  if (config.contract === SUITE_CONFIG_CONTRACT) {
    config.suite.manifest.path = resolveFrom(baseDir, config.suite.manifest.path);
    for (const binding of config.calibrationEvidence) {
      if (binding.source !== null) {
        binding.source.path = resolveFrom(baseDir, binding.source.path);
      }
    }
  }
  return config;
}

async function runConfiguredRelease(configPath: string): Promise<number> {
  const config = await loadConfig(configPath);
  const report = config.contract === SUITE_CONFIG_CONTRACT
    ? await runSuiteRelease(config)
    : await runShadow(config);

  await mkdir(config.output.dir, { recursive: true });
  const jsonPath = join(config.output.dir, 'report.json');
  const mdPath = join(config.output.dir, 'report.md');
  if (report.contract === SUITE_REPORT_CONTRACT) {
    await writeFile(jsonPath, serializeSuiteReport(report));
    await writeFile(mdPath, renderSuiteMarkdown(report), 'utf8');
    console.log(
      `decision: ${report.decision} | criteria ${report.criteria.length}, ` +
      `candidate assessment ${report.candidateAssessment.status}, ` +
      `precedence ${report.decisionPrecedence}`,
    );
  } else {
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n');
    await writeFile(mdPath, renderMarkdown(report), 'utf8');
    const { totals } = report;
    console.log(
      `decision: ${report.decision} | pass rate ${(totals.passRate * 100).toFixed(1)}% ` +
        `(${totals.passed}/${totals.total}), regressions ${totals.regressions}, ` +
        `evaluated ${totals.evaluated}/${totals.total}, errored ${totals.errored}` +
        (totals.abstained === 0 ? '' : `, abstained ${totals.abstained}`),
    );
    console.log(`reason: ${explainReportDecision(report).reason}`);
  }
  console.log(`report: ${jsonPath}`);
  console.log(`report: ${mdPath}`);

  if (report.decision === 'inconclusive') {
    if (report.contract === SUITE_REPORT_CONTRACT) {
      const evidenceError = report.candidateAssessment.status === 'completed'
        ? report.candidateAssessment.report.criteria.find((entry) => entry.evidence.error !== undefined)
          ?.evidence.error
        : undefined;
      console.error(
        `dailies inconclusive: release policy stopped at ` +
          `${report.decisionPrecedence}. Incomplete or unverifiable required evidence is not a ` +
          `decision on the candidate.` +
          (evidenceError === undefined ? '' : ` First evidence error: ${evidenceError}.`) +
          ` Exiting ${EXIT_RUN_ERROR} (run error).`,
      );
    } else {
      const { totals } = report;
      if (
        totals.errored === 0 &&
        report.trust.status === 'complete' &&
        !report.trust.admissible
      ) {
        console.error(
          `dailies inconclusive: complete ${report.trust.class} evidence is not admitted by ` +
            `the configured trust policy. To admit it deliberately, add "${report.trust.class}" to ` +
            `trustPolicy.admissibleClasses` +
            (report.trust.class === 'self_reported'
              ? ` and record why in trustPolicy.selfReportedOverride.reason`
              : '') +
            `. Exiting ${EXIT_RUN_ERROR} (run error).`,
        );
      } else {
        console.error(
          `dailies inconclusive: ${totals.errored} of ${totals.total} items errored and ` +
            `${totals.evaluated}/${totals.total} were fully evaluated. Incomplete evidence is not ` +
            `a decision on the candidate. Exiting ${EXIT_RUN_ERROR} (run error).`,
        );
      }
    }
  }
  return decideExitCode(report);
}

async function main(): Promise<number> {
  let exitCode = 0;
  const program = new Command()
    .name('dailies')
    .enablePositionalOptions()
    .description(
      'Evaluate an AI release candidate and emit a promote/block/inconclusive report',
    )
    .version(PACKAGE_VERSION, '-V, --version', 'print the installed dailies version')
    .option('--config <path>', 'path to a Dailies JSON configuration');

  program
    .command('init')
    .description('create a runnable starter configuration and regression corpus')
    .argument('[directory]', 'directory to initialize', '.')
    .action(async (directory: string) => {
      const result = await initializeDailiesProject(directory);
      console.log(`created: ${result.inputsPath}`);
      console.log(`created: ${result.configPath}`);
      console.log(`next: ${result.nextCommand}`);
    });

  program
    .command('digest')
    .description(
      'recompute the JSONL input digest and line count and update inputs.digest and scope.expectedItems ' +
        '(and judge.digest for an imported result file)',
    )
    .requiredOption('--config <path>', 'path to a Dailies JSON configuration')
    .option('--check', 'report whether the config matches the input artifact without writing', false)
    .action(async (options: { config: string; check: boolean }) => {
      activeConfigPath = options.config;
      const result = await syncInputDigest(options.config, { check: options.check });
      for (const line of formatDigestSyncResult(result, options.check)) console.log(line);
      if (options.check && !result.matches) exitCode = EXIT_DIGEST_MISMATCH;
    });

  program
    .command('sign')
    .description('sign the exact bytes of a report with an Ed25519 private key (dailies/decision-signature/v1)')
    .requiredOption('--report <path>', 'path to report.json')
    .option('--key <path>', `PEM Ed25519 private key; defaults to the ${SIGNING_KEY_ENV} environment variable`)
    .option('--out <path>', 'where to write the signature (default: report.signature.json next to the report)')
    .action(async (options: { report: string; key?: string; out?: string }) => {
      const pem = options.key === undefined ? process.env[SIGNING_KEY_ENV] : await readFile(options.key, 'utf8');
      if (pem === undefined || pem.trim() === '') {
        throw new Error(`no signing key: pass --key <path> or set ${SIGNING_KEY_ENV} to a PEM Ed25519 private key`);
      }
      const record = signDecisionRecord(await readFile(options.report), loadSigningKey(pem));
      const out = options.out ?? defaultSignaturePath(options.report);
      await writeFile(out, JSON.stringify(record, null, 2) + '\n', 'utf8');
      console.log(`signed: ${out}`);
      console.log(`key: ${record.keyId}`);
      console.log(`decision: ${record.subject.decision}`);
    });

  program
    .command('verify')
    .description('verify a report against its detached signature and the public keys you trust')
    .requiredOption('--report <path>', 'path to report.json')
    .requiredOption('--public-key <paths...>', 'trusted PEM Ed25519 public key(s)')
    .option('--signature <path>', 'signature to check (default: report.signature.json next to the report)')
    .action(async (options: { report: string; publicKey: string[]; signature?: string }) => {
      const keys = await Promise.all(
        options.publicKey.map(async (path) => loadVerificationKey(await readFile(path, 'utf8'))),
      );
      const signaturePath = options.signature ?? defaultSignaturePath(options.report);
      let record: unknown;
      try {
        record = JSON.parse(await readFile(signaturePath, 'utf8'));
      } catch (error) {
        throw new Error(`could not read the signature ${signaturePath}: ${error instanceof Error ? error.message : String(error)}`);
      }
      const result = verifyDecisionRecord(await readFile(options.report), record, keys);
      if (!result.verified) {
        console.error(`not verified (${result.reason}): ${result.message}`);
        exitCode = EXIT_NOT_VERIFIED;
        return;
      }
      console.log(`verified: ${result.decisionStatement}`);
      console.log(`key: ${result.keyId}`);
    });

  program.action(async () => {
    const { config: configPath } = program.opts<{ config?: string }>();
    if (configPath === undefined) {
      throw new Error(
        'missing --config <path>; run `dailies init` to create a starter configuration',
      );
    }
    activeConfigPath = configPath;
    exitCode = await runConfiguredRelease(configPath);
  });

  await program.parseAsync();
  return exitCode;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    const message = err instanceof z.ZodError
      ? `validation failed\n${z.prettifyError(err)}`
      : err instanceof Error ? err.message : String(err);
    console.error(`dailies error: ${withHint(message)}`);
    process.exitCode = EXIT_RUN_ERROR;
  });
