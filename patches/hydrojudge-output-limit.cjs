'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Preserve the requested OLE verdict policy while keeping HydroJudge's upstream
// file-based stdout/stderr collectors and memory accounting. Reviewed for 4.0.6
// and 4.1.0 (4.1.0 only adds the exitOrder field to sandbox.ts).
// Fail closed if the upstream implementation changes.
const root = process.argv[2] || path.join(process.cwd(), 'node_modules', '@hydrooj', 'hydrojudge');
const metadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!['4.0.6', '4.1.0'].includes(metadata.version)) throw new Error(`Review the output-limit patch for HydroJudge ${metadata.version}`);
const file = path.join(root, 'src', 'sandbox.ts');
let source = fs.readFileSync(file, 'utf8');
function replaceOnce(previous, replacement, label) {
  if (source.split(previous).length !== 2) throw new Error(`HydroJudge ${label} does not match the expected version`);
  source = source.replace(previous, replacement);
}
replaceOnce(
  '[SandboxStatus.OutputLimitExceeded, STATUS.STATUS_RUNTIME_ERROR]',
  '[SandboxStatus.OutputLimitExceeded, STATUS.STATUS_OUTPUT_LIMIT_EXCEEDED]',
  'output-limit mapping',
);
replaceOnce(
  'copyOutMax: Math.floor(1024 * 1024 * stdioLimit * 3)',
  'copyOutMax: Math.floor(1024 * 1024 * Math.max(256, stdioLimit * 3))',
  'regular-file copy-out limit',
);
const marker = "    ret.stdout = ret.files[outname] || '';";
replaceOnce(marker, `    // Preserve an explicit sandbox OLE even when copying the output file failed.
    // Give recorded standard-stream overflow OLE priority over later TLE/MLE.
    if (result.status === SandboxStatus.OutputLimitExceeded
        || result.fileError?.some((error) => (['stdout', 'stderr'].includes(error.name)
        && error.type === 'CollectSizeExceeded')
        || (error.name === outname && error.type === 'CopyOutSizeExceeded'))) {
        ret.status = STATUS.STATUS_OUTPUT_LIMIT_EXCEEDED;
    }
${marker}`, 'collector status handling');
fs.writeFileSync(file, source);
console.log(`Patched HydroJudge ${metadata.version} output-limit status; upstream collectors retained`);
