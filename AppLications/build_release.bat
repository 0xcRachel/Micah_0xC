@echo off
REM Micah 0xC release build + sign.
REM
REM Tauri's bundler (`tauri build`) reads ONLY TAURI_SIGNING_PRIVATE_KEY.
REM The _PATH variant is honored solely by `tauri signer sign -f`, NOT by
REM the bundler ? that mismatch caused "no private key" build failures.
REM This script exports the key CONTENT plus its PASSWORD (read from a
REM local file, because Windows cannot hold an empty env var and the key
REM is encrypted with a real password).
setlocal
set "KEYFILE=C:\Users\Rachel\.tauri\micah0xc.key"
set "PASSFILE=C:\Users\Rachel\.tauri\micah0xc.pass"
if not exist "%KEYFILE%" (
  echo [ERROR] Signing key not found: %KEYFILE%
  exit /b 1
)
if not exist "%PASSFILE%" (
  echo [ERROR] Signing password file not found: %PASSFILE%
  exit /b 1
)
set /p TAURI_SIGNING_PRIVATE_KEY=<"%KEYFILE%"
set /p TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<"%PASSFILE%"
if "%TAURI_SIGNING_PRIVATE_KEY%"=="" (
  echo [ERROR] Failed to read signing key content from %KEYFILE%
  exit /b 1
)
if "%TAURI_SIGNING_PRIVATE_KEY_PASSWORD%"=="" (
  echo [ERROR] Failed to read signing password from %PASSFILE%
  exit /b 1
)
cd /d D:\0xcMain\AppLications
REM Call the local CLI directly. `npx` inside a batch with setlocal resolves
REM the wrong prefix on this machine and falls back to the registry stub.
call node_modules\.bin\tauri.cmd build %*
