@echo off
setlocal
cd /d "%~dp0\.."

set "VSDEV="
if exist "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" (
  for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find Common7\Tools\VsDevCmd.bat`) do set "VSDEV=%%i"
)
if not defined VSDEV if exist "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat" set "VSDEV=%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat"
if not defined VSDEV if exist "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" set "VSDEV=%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if not defined VSDEV (
  echo [demo:cpp] Visual Studio C++ Build Tools not found.
  exit /b 1
)

call "%VSDEV%" -arch=x64 -host_arch=x64 >nul || exit /b 1
if not exist build\windows mkdir build\windows

cl /nologo /utf-8 /EHsc /std:c++20 ^
  /MD ^
  /Isdk\modules\foundation\cpp\include ^
  demo\cpp\ofstd_roundtrip.cpp ^
  sdk\modules\foundation\cpp\lib\windows-x64\ofsl_foundation.lib ^
  bcrypt.lib ^
  /Fe:build\windows\ofstd_cpp_demo.exe
if errorlevel 1 exit /b %ERRORLEVEL%

copy /Y "sdk\modules\foundation\cpp\bin\windows-x64\ofsl_foundation.dll" "build\windows\ofsl_foundation.dll" >nul || exit /b 1
echo [demo:cpp] BUILD PASS active C ABI/C++ Native
exit /b 0
