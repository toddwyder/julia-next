// The owner's one Google sign-in for voice adding, from their Windows PC to the server's sync.
//
// Google puts a one-time code in a cookie that no web page or bookmark button can read. So the
// Voice adding page hands out a small Windows file that opens a Chrome window with an empty
// profile, waits for the sign-in, and opens the page again with the code after the `#`, which is
// never sent to a server. The page saves it for the household (firestore.rules lets nobody read
// it), and scripts/keep-sync.ts turns it into the Google master token and keeps that on the server.

import { TEST_SITE_FIREBASE_CONFIG } from './site.ts';

/** Where the page leaves the code for the sync. */
export const SIGN_IN = 'keepSignIn/pending';
export type SignInRequest = { code: string; email: string; sentAt: string };

/** The sync runs for the real Julia alone, so on the test site a code would only be left lying. */
export const keepSignInOff = (projectId: string | undefined) => projectId === TEST_SITE_FIREBASE_CONFIG.projectId;

/** Leaves the code for the sync, or refuses to. `write` is Firestore's `setDoc`. */
export async function leaveSignInCode<Db extends { app: { options: { projectId?: string } } }>(
  db: Db, request: SignInRequest, write: (db: Db, path: string, request: SignInRequest) => Promise<void>,
): Promise<void> {
  if (keepSignInOff(db.app.options.projectId)) throw new Error('Voice adding stays on the real Julia: no sign-in code is saved on the test site.');
  await write(db, SIGN_IN, request);
}

/** A code older than this is past use. */
export const CODE_LASTS = 30 * 60_000;

export const SIGN_IN_FILE = 'julia-google-sign-in.cmd';

/** The code and the download's own number in the address the Windows file opens, or nothing. */
export function readReturn(hash: string): { code: string; nonce: string } | null {
  const values = new URLSearchParams(hash.replace(/^#/, ''));
  const code = values.get('code');
  const nonce = values.get('nonce');
  return code?.startsWith('oauth2_4/') && nonce ? { code, nonce } : null;
}

// PowerShell, as Windows has it. It reads one cookie of one site from the window it opened itself.
const SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
try {
  $chrome = @($env:ProgramFiles, ${'$'}{env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ } |
    ForEach-Object { Join-Path $_ 'Google\Chrome\Application\chrome.exe' } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $chrome) { throw 'Google Chrome was not found on this PC.' }
  $folder = Join-Path ([IO.Path]::GetTempPath()) "julia-sign-in-$nonce"
  $port = Get-Random -Minimum 20000 -Maximum 60000
  $window = Start-Process $chrome -PassThru -ArgumentList "--remote-debugging-port=$port", "--user-data-dir=$([char]34)$folder$([char]34)", '--no-first-run', '--no-default-browser-check', 'https://accounts.google.com/EmbeddedSetup'
  Write-Host 'Sign in to Google in the window that just opened, then press I agree.'
  $code = $null
  $until = (Get-Date).AddMinutes(10)
  while (-not $code -and (Get-Date) -lt $until -and -not $window.HasExited) {
    Start-Sleep -Seconds 1
    try {
      $address = (Invoke-RestMethod "http://127.0.0.1:$port/json/version").webSocketDebuggerUrl
      $socket = New-Object Net.WebSockets.ClientWebSocket
      $never = [Threading.CancellationToken]::None
      $socket.ConnectAsync([Uri]$address, $never).Wait()
      $ask = [Text.Encoding]::UTF8.GetBytes('{"id":1,"method":"Storage.getCookies"}')
      $socket.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $ask)), 'Text', $true, $never).Wait()
      $answer = New-Object IO.MemoryStream
      $buffer = New-Object byte[] 65536
      do {
        $got = $socket.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buffer)), $never)
        if (-not $got.Wait(5000)) { throw 'Chrome did not answer.' }
        $answer.Write($buffer, 0, $got.Result.Count)
      } until ($got.Result.EndOfMessage)
      $cookies = ([Text.Encoding]::UTF8.GetString($answer.ToArray()) | ConvertFrom-Json).result.cookies
      $code = ($cookies | Where-Object { $_.name -eq 'oauth_token' -and $_.domain -eq 'accounts.google.com' } | Select-Object -First 1).value
      if ($code) {
        $bye = [Text.Encoding]::UTF8.GetBytes('{"id":2,"method":"Browser.close"}')
        $socket.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $bye)), 'Text', $true, $never).Wait()
      }
      $socket.Dispose()
    } catch {}
  }
  if (-not $window.HasExited) { $window.WaitForExit(10000) | Out-Null }
  if (-not $window.HasExited) { $window.Kill() }
  # The window's profile holds the Google sign-in, so it goes.
  foreach ($try in 1..10) {
    Remove-Item -Recurse -Force $folder -ErrorAction SilentlyContinue
    if (-not (Test-Path $folder)) { break }
    Start-Sleep -Seconds 1
  }
  if (-not $code) { throw 'No sign-in was seen.' }
  Start-Process $chrome -ArgumentList "$([char]34)$page#code=$([Uri]::EscapeDataString($code))&nonce=$nonce$([char]34)"
} catch {
  Write-Host "$($_.Exception.Message) Run this file again."
  Read-Host 'Press Enter to close'
}
`;

/** The Windows file itself: a .cmd that runs the PowerShell below its second line. */
export function signInFile(page: string, nonce: string): string {
  if (/['\r\n]/.test(page + nonce)) throw new Error('not an address');
  return [
    '@echo off',
    `set "JULIA_FILE=%~f0" & powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ((Get-Content -LiteralPath $env:JULIA_FILE | Select-Object -Skip 3) -join [char]10)"`,
    'exit /b',
    `$page = '${page}'`,
    `$nonce = '${nonce}'`,
    ...SCRIPT.split('\n'),
  ].join('\r\n');
}
