param([switch]$Initialize,[string]$File)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$homeDir="$env:LOCALAPPDATA\RazberiWindowsSigning"
$secret="$homeDir\release.dpapi"
$public="$PSScriptRoot\update-public.xml"
$rsa=[Security.Cryptography.RSACryptoServiceProvider]::new(3072)
$rsa.PersistKeyInCsp=$false
try {
    if($Initialize) {
        if((Test-Path $secret) -or (Test-Path $public)){throw 'Refusing to overwrite an existing signing identity'}
        New-Item $homeDir -ItemType Directory -Force | Out-Null
        $sealed=[Security.Cryptography.ProtectedData]::Protect($rsa.ExportCspBlob($true),$null,'CurrentUser')
        [IO.File]::WriteAllBytes($secret,$sealed)
        [IO.File]::WriteAllText($public,$rsa.ToXmlString($false))
        return
    }
    if(!$File){$File=Join-Path (Split-Path $PSScriptRoot -Parent) 'Razberi.exe'}
    $filePath=(Resolve-Path -LiteralPath $File).Path
    $rsa.ImportCspBlob([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($secret),$null,'CurrentUser'))
    if($rsa.ToXmlString($false) -ne [IO.File]::ReadAllText($public).Trim()){throw 'Wrong signing key'}
    $data=[IO.File]::ReadAllBytes($filePath)
    $signature=$rsa.SignData($data,'SHA256')
    if(!$rsa.VerifyData($data,'SHA256',$signature)){throw 'Signature verification failed'}
    [IO.File]::WriteAllBytes("$filePath.sig",$signature)
} finally {
    $rsa.Dispose()
}
