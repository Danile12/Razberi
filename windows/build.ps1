param([switch]$Check,[switch]$Stage,[switch]$Online,[switch]$CheckUpdate)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$cache="$env:TEMP\opencode"
$build="$cache\Razberi-Windows"
$zip="$cache\sona-web.zip"
$csc="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
New-Item $build -ItemType Directory -Force | Out-Null
if(!(Test-Path $zip)){
  & curl.exe -fsSL 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4022.49/microsoft.web.webview2.1.0.4022.49.nupkg' -o $zip
}
if((Get-FileHash $zip).Hash -ne 'EE9DE67E5BB9EF3A96C5689B2EFC8188E2DF160A0E79234C0404243782FDE5FB'){throw 'Invalid WebView2 package'}
& tar.exe -xf $zip -C $build lib/net462 build/native/x64/WebView2Loader.dll LICENSE.txt NOTICE.txt
if($LASTEXITCODE){throw 'WebView2 extraction failed'}
Add-Type -AssemblyName System.Drawing
$bmp=New-Object Drawing.Bitmap 64,64
$g=[Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode='AntiAlias'
$pen=New-Object Drawing.Pen ([Drawing.Color]::FromArgb(37,36,30)),4
$pen.LineJoin='Round'
$paper=[Drawing.Point[]]@('21,4','51,10','44,44','14,38')
$pocket=[Drawing.Point[]]@('6,18','32,28','58,18','57,45','32,59','7,45')
$g.FillPolygon([Drawing.Brushes]::White,$paper)
$g.DrawPolygon($pen,$paper)
$g.FillPolygon([Drawing.Brushes]::Gold,$pocket)
$g.DrawPolygon($pen,$pocket)
foreach($x in 23,41){$g.DrawLine($pen,$x,35,$x,39)}
$g.DrawArc($pen,27,38,10,9,10,160)
$ico=[Drawing.Icon]::FromHandle($bmp.GetHicon())
$file=[IO.File]::Create("$build\app.ico")
$ico.Save($file)
$file.Close()
$ico.Dispose()
$g.Dispose()
$bmp.Dispose()
$flags=@('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',"/win32icon:$build\app.ico","/win32manifest:$PSScriptRoot\app.manifest")
$flags+='/r:System.Security.dll','/r:System.Web.Extensions.dll'
$flags+="/resource:$PSScriptRoot\update-public.xml,update-public.xml"
foreach($name in 'Microsoft.Web.WebView2.Core','Microsoft.Web.WebView2.WinForms'){
  $dll="$build\lib\net462\$name.dll"
  $flags+="/r:$dll","/resource:$dll,$name"
}
foreach($asset in Get-ChildItem "$root\web" -File){$flags+="/resource:$($asset.FullName),$($asset.Name)"}
& "$root\vendor.ps1"
foreach($asset in Get-ChildItem "$cache\Razberi-Vendor-Desktop\dist" -File){
  $dest="$build\$($asset.Name).gz"
  $gz=[IO.Compression.GZipStream]::new([IO.File]::Create($dest),[IO.Compression.CompressionMode]::Compress)
  $inputFile=$asset.OpenRead()
  try{$inputFile.CopyTo($gz)}finally{$gz.Dispose();$inputFile.Dispose()}
  $flags+="/resource:$dest,$($asset.Name).gz"
}
$flags+="/resource:$build\build\native\x64\WebView2Loader.dll,loader","/resource:$build\LICENSE.txt,LICENSE.txt","/resource:$build\NOTICE.txt,NOTICE.txt"
if($CheckUpdate){
  $test=New-Item "$build\Upgrade-$([Guid]::NewGuid().ToString('N'))" -ItemType Directory
  $flags+='/define:CHECK_UPDATE','/main:UpgradeCheck',"/out:$test\Running.exe"
}elseif($Check){
  $flags+='/define:CHECK',"/out:$build\Test.exe","/resource:$PSScriptRoot\test.js,test.js"
}elseif($Stage){$flags+="/out:$build\Razberi.exe"}
else{$flags+="/out:$root\Razberi.exe"}
& $csc @flags "$PSScriptRoot\*.cs"
if($LASTEXITCODE){throw 'Compilation failed'}
if($CheckUpdate){
  $binary=if($Stage){"$build\Razberi.exe"}else{"$root\Razberi.exe"}
  $process=Start-Process "$test\Running.exe" -ArgumentList "`"$binary`"" -PassThru -Wait
  Get-Content "$test\result.txt" -Encoding UTF8
  if($process.ExitCode){throw 'Updater check failed'}
}
if($Check){
  $env:RAZBERI_TEST=[Guid]::NewGuid().ToString('N')
  $env:RAZBERI_ONLINE=if($Online){'yes'}else{'no'}
  $jdk="$env:TEMP\opencode\SonaAndroid\jdk-17.0.21.1+2\bin"
  $env:RAZBERI_JAVA="$jdk\java.exe"
  if(!(Test-Path $env:RAZBERI_JAVA)){throw 'Build Android first to install the test JDK'}
  & "$jdk\javac.exe" -encoding UTF-8 -d $build "$root\android\LanClient.java" "$PSScriptRoot\SyncCheck.java"
  if($LASTEXITCODE){throw 'Java check compilation failed'}
  $profile="$env:LOCALAPPDATA\Razberi-Test-$env:RAZBERI_TEST"
  Write-Output $profile
  foreach($phase in 'first','background','restart','exit'){
    $env:RAZBERI_PHASE=$phase
    $process=Start-Process "$build\Test.exe" -ArgumentList '--tray' -PassThru
    if(!$process.WaitForExit(150000)){$process.Kill();throw 'Test timed out'}
    $result=Get-Content "$profile\result.txt" -Encoding UTF8
    Write-Output $result
    if($result -ne "$phase OK"){throw 'Test failed'}
  }
  if([IO.File]::ReadAllText("$profile\saved.txt") -ne 'test data'){throw 'Incorrect download contents'}
}
