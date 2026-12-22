param([string]$Platform='Desktop')
$ErrorActionPreference='Stop'
$cache="$env:TEMP\opencode\Razberi-Vendor-$Platform"
New-Item $cache -ItemType Directory -Force | Out-Null
function Package($name,$url,$sha){
    $tgz="$cache\$name.tgz"
    if(!(Test-Path $tgz)){ & curl.exe -fsSL --retry 2 $url -o $tgz }
    $algorithm=[Security.Cryptography.SHA512]::Create()
    try { $actual=[Convert]::ToBase64String($algorithm.ComputeHash([IO.File]::ReadAllBytes($tgz))) }
    finally { $algorithm.Dispose() }
    if($actual -cne $sha){throw "Incorrect SHA512 for $name"}
    New-Item "$cache\$name" -ItemType Directory -Force | Out-Null
    & tar.exe -xzf $tgz -C "$cache\$name"
    if($LASTEXITCODE){throw "Failed extracting $name"}
}
Package 'ocr' 'https://registry.npmjs.org/tesseract.js/-/tesseract.js-6.0.1.tgz' '/sPvMvrCtgxnNRCjbTYbr7BRu0yfWDsMZQ2a/T5aN/L1t8wUQN6tTWv6p6FwzpoEBA0jrN2UD2SX4QQFRdoDbA=='
Package 'core' 'https://registry.npmjs.org/tesseract.js-core/-/tesseract.js-core-6.0.0.tgz' '1Qncm/9oKM7xgrQXZXNB+NRh19qiXGhxlrR8EwFbK5SaUbPZnS5OMtP/ghtqfd23hsr1ZvZbZjeuAGcMxd/ooA=='
Package 'scan' 'https://registry.npmjs.org/jsqr/-/jsqr-1.4.0.tgz' 'dxLob7q65Xg2DvstYkRpkYtmKm2sPJ9oFhrhmudT1dZvNFFTlroai3AWSpLey/w5vMcLBXRgOJsbXpdN9HzU/A=='
Package 'qr' 'https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-1.4.4.tgz' 'HM7yY8O2ilqhmULxGMpcHSF1EhJJ9yBj8gvDEuZ6M+KGJ0YY2hKpnXvRD+hZPLrDVck3ExIGhmPtSdcjC+guuw=='
$out="$cache\dist"
New-Item $out -ItemType Directory -Force | Out-Null
Copy-Item "$cache\qr\package\qrcode.js","$cache\scan\package\dist\jsQR.js","$cache\ocr\package\dist\tesseract.min.js","$cache\ocr\package\dist\worker.min.js" $out -Force
Copy-Item "$cache\core\package\tesseract-core-lstm.wasm.js" "$out\core.js" -Force
Copy-Item "$cache\core\package\LICENSE" "$out\Apache-2.txt" -Force
# Tesseract.js 6.0.1 passes the model bytes instead of the language code to Init.
$worker="$out\worker.min.js"
$source=[IO.File]::ReadAllText($worker)
$pattern='t?t:t.data})).join("+")'
if(!$source.Contains($pattern)){throw 'Unexpected OCR worker version'}
[IO.File]::WriteAllText($worker,"// Modified by Razberi: initialize from language codes.`n"+$source.Replace($pattern,'t?t:t.code})).join("+")'))
