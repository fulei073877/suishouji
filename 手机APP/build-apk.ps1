# 拾光随手记 · 安卓 APK 一键打包
# 用法：在本目录右键「使用 PowerShell 运行」，或在 PowerShell 里执行：
#   powershell -ExecutionPolicy Bypass -File .\build-apk.ps1
#
# 依赖：C:\android-tc 下的 JDK17 + build-tools 34 + platform 34（已随项目准备好）
# 产物：build\shiguang-suishouji.apk（已签名，可直接安装）

$ErrorActionPreference = 'Stop'

# 脚本所在目录就是 App 工程根目录：以后文件夹再改名也不用动这一行
if ($PSScriptRoot) { $root = $PSScriptRoot } else { $root = 'D:\程序源码\shiguang-suishouji\手机APP' }
$work = 'C:\suishouji-build'        # 编译必须在纯英文路径，中文路径 aapt2 会报错
$tc   = 'C:\android-tc'
$bt   = "$tc\android-14"
$aj   = "$tc\android-34\android.jar"
$jdk  = "$tc\jdk-17.0.21.1+2"
$ks   = "$root\signing\suishouji.keystore"

$env:JAVA_HOME = $jdk
$env:Path = "$jdk\bin;$env:Path"

# 1. 同步源码到英文工作目录
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force -Path $work | Out-Null
Copy-Item -Recurse -Force "$root\src\*" $work
New-Item -ItemType Directory -Force -Path "$work\build\flat", "$work\build\gen", "$work\build\classes", "$work\build\dex" | Out-Null

# 2. 资源编译 + 链接
& "$bt\aapt2.exe" compile --dir "$work\res" -o "$work\build\flat\res.zip"
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile 失败' }
& "$bt\aapt2.exe" link -o "$work\build\base-unsigned.apk" -I $aj --manifest "$work\AndroidManifest.xml" `
    -A "$work\assets" --java "$work\build\gen" --min-sdk-version 23 --target-sdk-version 34 `
    --version-code 1 --version-name 1.0.0 --auto-add-overlay "$work\build\flat\res.zip"
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link 失败' }

# 3. Java 编译
$srcs = @(Get-ChildItem -Recurse -Filter *.java "$work\java", "$work\build\gen" | ForEach-Object { $_.FullName })
& "$jdk\bin\javac.exe" -source 8 -target 8 -encoding UTF-8 -classpath $aj -d "$work\build\classes" $srcs
if ($LASTEXITCODE -ne 0) { throw 'javac 失败' }

# 4. dex
$classes = @(Get-ChildItem -Recurse "$work\build\classes" -Filter *.class | ForEach-Object { $_.FullName })
& "$bt\d8.bat" --release --min-api 23 --lib $aj --output "$work\build\dex" $classes
if ($LASTEXITCODE -ne 0) { throw 'd8 失败' }

# 5. dex 打进 APK
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$work\build\base-unsigned.apk", 'Update')
$old = $zip.GetEntry('classes.dex'); if ($old) { $old.Delete() }
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$work\build\dex\classes.dex", 'classes.dex', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
$zip.Dispose()

# 6. 对齐 + 签名
& "$bt\zipalign.exe" -p -f 4 "$work\build\base-unsigned.apk" "$work\build\base-aligned.apk"
& "$bt\apksigner.bat" sign --ks $ks --ks-key-alias suishouji --ks-pass pass:suishouji2026 `
    --key-pass pass:suishouji2026 --min-sdk-version 23 --out "$work\build\shiguang-suishouji.apk" "$work\build\base-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'apksigner 失败' }

# 7. 拷回项目目录
New-Item -ItemType Directory -Force -Path "$root\build" | Out-Null
Copy-Item -Force "$work\build\shiguang-suishouji.apk" "$root\build\shiguang-suishouji.apk"

$apk = Get-Item "$root\build\shiguang-suishouji.apk"
Write-Output ("打包完成：{0}（{1:N0} KB）" -f $apk.FullName, ($apk.Length / 1KB))
