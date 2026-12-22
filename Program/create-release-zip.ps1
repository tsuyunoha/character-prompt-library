param(
  [Parameter(Mandatory = $true)]
  [string]$ReleasePath
)

$ErrorActionPreference = 'Stop'
$release = [IO.Path]::GetFullPath($ReleasePath)
$program = Join-Path $release 'Program'
$exe = Join-Path $release 'character-prompt-library.exe'
$zip = Join-Path (Split-Path -Parent $release) 'character-prompt-library-windows-x64.zip'
if (-not (Test-Path -LiteralPath (Join-Path $program 'character-prompt-library-runtime.exe') -PathType Leaf)) { throw 'Packaged Electron runtime not found in Program' }

$launcherSource = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

public static class CharacterPromptLauncher
{
    [STAThread]
    public static int Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string program = Path.Combine(root, "Program");
        string executable = Path.Combine(program, "character-prompt-library-runtime.exe");
        if (!File.Exists(executable))
        {
            MessageBox.Show("找不到 Program\u8cc7\u6599\u593e\u5167\u7684\u7a0b\u5f0f\u6a94\u6848\u3002\u8acb\u5c07\u89d2\u8272\u63d0\u8a5e\u5eab.exe\u3001Program \u8207 UserData \u653e\u5728\u540c\u4e00\u500b\u8cc7\u6599\u593e\u3002", "角色提詞庫", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        try
        {
            Process.Start(new ProcessStartInfo(executable) { WorkingDirectory = program, UseShellExecute = false });
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.ToString(), "角色提詞庫無法啟動", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
'@
Add-Type -TypeDefinition $launcherSource -OutputAssembly $exe -OutputType WindowsApplication -ReferencedAssemblies 'System.Windows.Forms.dll'

$stageRoot = [IO.Path]::GetFullPath($env:TEMP)
$stage = Join-Path $stageRoot ('char-vault-release-' + [guid]::NewGuid().ToString('N'))
if (-not ([IO.Path]::GetFullPath($stage)).StartsWith($stageRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid temporary package path' }

$package = Join-Path $stage 'character-prompt-library'

try {
  New-Item -ItemType Directory -Path (Join-Path $package 'Program') -Force | Out-Null
  Copy-Item -Path (Join-Path $program '*') -Destination (Join-Path $package 'Program') -Recurse -Force
  Copy-Item -LiteralPath $exe -Destination $package
  $userData = Join-Path $package 'UserData'
  New-Item -ItemType Directory -Path $userData -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $userData 'README.txt') -Encoding UTF8 -Value '角色資料會儲存在此資料夾。請將此資料夾與 Program 一起保留。'
  Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal -Force
  Write-Host "Created upload package: $zip"
} finally {
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
