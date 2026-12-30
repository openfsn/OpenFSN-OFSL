@echo off
setlocal
for %%I in ("%~dp0..\..") do set "OFSTD_ROOT=%%~fI"
set "OFSTD_VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%OFSTD_VSWHERE%" exit /b 90
for /f "usebackq tokens=*" %%I in (`"%OFSTD_VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "OFSTD_VS=%%I"
if not defined OFSTD_VS exit /b 91
call "%OFSTD_VS%\VC\Auxiliary\Build\vcvars32.bat" >nul
if errorlevel 1 exit /b 92
set "OFSTD_BUILD=%OFSTD_ROOT%\temp\ofstd-foundation-native-x86"
if not exist "%OFSTD_BUILD%" mkdir "%OFSTD_BUILD%"
cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /WX "%OFSTD_ROOT%\cpp\runtime\ofsn_runtime.cpp" "%OFSTD_ROOT%\tests\ofstd\native\foundation_main.cpp" /I"%OFSTD_ROOT%\cpp\runtime" /I"%OFSTD_ROOT%\cpp\c_api" /I"%OFSTD_ROOT%\dist\cpp_sdk\foundation" bcrypt.lib /Fe:"%OFSTD_BUILD%\foundation_runtime_test.exe" /Fo%OFSTD_BUILD%\
if errorlevel 1 (
  rmdir /s /q "%OFSTD_BUILD%" >nul 2>&1
  exit /b 93
)
"%OFSTD_BUILD%\foundation_runtime_test.exe"
set "OFSTD_EXIT=%errorlevel%"
rmdir /s /q "%OFSTD_BUILD%" >nul 2>&1
exit /b %OFSTD_EXIT%
