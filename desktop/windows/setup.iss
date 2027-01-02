; The Windows installer, for Inno Setup 6. Built by desktop/windows/build.ps1. Installs for the current user only, so it needs no administrator.
#define Name "Open Model Chat"
[Setup]
AppId={{6E0B8B1B-2C0A-4B7E-9C58-7B1D0F3C9A41}
AppName={#Name}
AppVersion={#Version}
AppPublisher=Open Model Chat
AppPublisherURL=https://github.com/vipul080/open-model-chat
DefaultDirName={localappdata}\Programs\{#Name}
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputDir={#Out}
OutputBaseFilename=Open-Model-Chat-Setup
SetupIconFile=..\icon.ico
UninstallDisplayIcon={app}\icon.ico
UninstallDisplayName={#Name}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=no
[Tasks]
Name: desktop; Description: "Put an icon on the desktop"
[InstallDelete]
; an update must not leave files of the old version behind
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\python"
[Files]
Source: "{#Parts}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\icon.ico"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\python\pythonw.exe"; Parameters: "-I -B -X utf8 ""{app}\app\launcher.py"""; WorkingDir: "{app}"; IconFilename: "{app}\icon.ico"
Name: "{autodesktop}\{#Name}"; Filename: "{app}\python\pythonw.exe"; Parameters: "-I -B -X utf8 ""{app}\app\launcher.py"""; WorkingDir: "{app}"; IconFilename: "{app}\icon.ico"; Tasks: desktop
[Run]
Filename: "{app}\python\pythonw.exe"; Parameters: "-I -B -X utf8 ""{app}\app\launcher.py"""; WorkingDir: "{app}"; Description: "Open {#Name}"; Flags: postinstall nowait skipifsilent
[Code]
procedure CloseIt();
var Code: Integer;
begin
  if FileExists(ExpandConstant('{app}\app\launcher.py')) then
    if Exec(ExpandConstant('{app}\python\pythonw.exe'), ExpandConstant('-I -B -X utf8 "{app}\app\launcher.py" --quit'), '', SW_HIDE, ewWaitUntilTerminated, Code) then
      Sleep(2000);
end;
procedure CurStepChanged(Step: TSetupStep);
begin
  if Step = ssInstall then CloseIt();
end;
procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then CloseIt();
end;
