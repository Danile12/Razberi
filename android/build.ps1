$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$cache="$env:TEMP\opencode"
$sdk="$cache\SonaAndroid"
$build="$cache\Razberi-Android"
$sign="$env:LOCALAPPDATA\RazberiAndroidSigning"
New-Item $sdk,$sign -ItemType Directory -Force | Out-Null
function InstallTool($file,$url,$sha,$dir,$check){
    if(Test-Path $check){return}
    $zip="$cache\$file.zip"
    if(!(Test-Path $zip)){ & curl.exe -fsSL --retry 2 $url -o $zip }
    if((Get-FileHash $zip).Hash -ne $sha){throw "Incorrect SHA256: $file"}
    New-Item $dir -ItemType Directory -Force | Out-Null
    & tar.exe -xf $zip -C $dir
    if($LASTEXITCODE -or !(Test-Path $check)){throw "Failed extracting $file"}
}
$jdk="$sdk\jdk-17.0.21.1+2\bin"
$tools="$sdk\build-tools\android-15"
$androidJar="$sdk\platforms\android-35\android.jar"
InstallTool 'sona-jdk17' 'https://aka.ms/download-jdk/microsoft-jdk-17.0.21.1-1-windows-x64.zip' '364901796b376c427b4a0ff1caebc7ed37c0b055d6a1846b2e2258fc3b166683' $sdk "$jdk\java.exe"
InstallTool 'sona-android-build' 'https://dl.google.com/android/repository/build-tools_r35_windows.zip' '5753C679A1B90BCF6FBC9945A2CE39DFB9E74F1DF0831A1E1866AE5B594326F0' "$sdk\build-tools" "$tools\aapt2.exe"
InstallTool 'sona-android-platform' 'https://dl.google.com/android/repository/platform-35_r02.zip' '0988CACAD01B38A18A47BAC14A0695F246BC76C1B06C0EEB8EB0DC825AB0C8E0' "$sdk\platforms" $androidJar
function Run {
    $cmd=$args[0]
    $options=$args[1..($args.Length-1)]
    & $cmd @options
    if($LASTEXITCODE){throw "$cmd failed: $LASTEXITCODE"}
}
if(Test-Path $build){Remove-Item -Recurse -Force -LiteralPath $build}
New-Item "$build\assets","$build\classes" -ItemType Directory -Force | Out-Null
Copy-Item "$root\web\*" "$build\assets"
& "$root\vendor.ps1" -Platform Android
Copy-Item "$cache\Razberi-Vendor-Android\dist\*" "$build\assets"
Copy-Item "$PSScriptRoot\res" $build -Recurse
Copy-Item "$PSScriptRoot\AndroidManifest.xml","$PSScriptRoot\*.java" $build
Push-Location $build
try{
    Run "$tools\aapt2.exe" compile --dir res -o resources.zip
    Run "$tools\aapt2.exe" link -I $androidJar -o base.apk --manifest AndroidManifest.xml --java src -A assets resources.zip
    $sources=@(Get-ChildItem -Recurse -Filter '*.java' | ForEach-Object {$_.FullName})
    Run "$jdk\javac.exe" -encoding UTF-8 -source 8 -target 8 -bootclasspath "$androidJar;$tools\core-lambda-stubs.jar" -d classes @sources
    Run "$jdk\jar.exe" cf compiled.jar -C classes .
    Run "$jdk\java.exe" -cp "$tools\lib\d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib $androidJar --output . compiled.jar
    Run "$jdk\jar.exe" uf base.apk classes.dex
    Run "$tools\zipalign.exe" -f -p 4 base.apk aligned.apk
    $key="$sign\Razberi.p12"
    $secret="$sign\password.dpapi"
    if(!(Test-Path $secret)){
        if(Test-Path $key){throw 'Restore original signing password before building'}
        $bytes=New-Object byte[] 32
        $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
        $rng.GetBytes($bytes)
        $rng.Dispose()
        $protected=ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
        ConvertFrom-SecureString $protected | Set-Content $secret -Encoding ASCII
    }
    $pw=Get-Content $secret | ConvertTo-SecureString
    $env:RAZBERI_ANDROID_PASS=[Net.NetworkCredential]::new('razberi',$pw).Password
    if(!(Test-Path $key)){
        Run "$jdk\keytool.exe" -genkeypair -keystore $key -storetype PKCS12 '-storepass:env' RAZBERI_ANDROID_PASS -keyalg RSA -keysize 3072 -validity 12000 -alias razberi -dname 'CN=Razberi Android'
    }
    Run "$jdk\java.exe" -jar "$tools\lib\apksigner.jar" sign --ks $key --ks-pass env:RAZBERI_ANDROID_PASS --v4-signing-enabled false --out Razberi.apk aligned.apk
    Run "$jdk\java.exe" -jar "$tools\lib\apksigner.jar" verify --verbose Razberi.apk
    Run "$tools\zipalign.exe" -c 4 Razberi.apk
    Copy-Item Razberi.apk "$root\Razberi.apk" -Force
}finally{
    Remove-Item Env:\RAZBERI_ANDROID_PASS -ErrorAction SilentlyContinue
    Pop-Location
}
