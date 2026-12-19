import { spawn } from 'node:child_process';
import path from 'node:path';

function run(cmd: string, args: string[], opts: { verbatim?: boolean; env?: Record<string, string> } = {}) {
  const child = spawn(cmd, args, {
    // A detached PowerShell on Windows gets no console and quits without doing
    // anything. Windows doesn't need it: children outlive their parent there.
    detached: process.platform !== 'win32',
    stdio: 'ignore',
    windowsHide: true,
    windowsVerbatimArguments: opts.verbatim,
    env: { ...process.env, ...opts.env },
  });
  child.on('error', () => {});
  child.unref();
}

/** Open a URL, file or folder with the default app. Nothing is passed through a shell. */
export function openTarget(target: string) {
  if (process.platform === 'win32') {
    // The target travels in an environment variable, so no name can be parsed as code.
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:OPTAQ_TARGET'], {
      env: { OPTAQ_TARGET: target },
    });
  } else if (process.platform === 'darwin') run('open', [target]);
  else run('xdg-open', [target]);
}

/** Show a file in its folder without running it. */
export function revealFile(file: string) {
  // Windows file names can't contain quotes, so quoting the path is enough.
  if (process.platform === 'win32') run('explorer.exe', [`/select,"${file}"`], { verbatim: true });
  else if (process.platform === 'darwin') run('open', ['-R', file]);
  else run('xdg-open', [path.dirname(file)]);
}
