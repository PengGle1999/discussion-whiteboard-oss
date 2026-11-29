# Metadata only. Fixed script; no file contents, writes, network or expression evaluation.
$ErrorActionPreference = 'Stop'
$taskUtf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $taskUtf8
[Console]::OutputEncoding = $taskUtf8
function Test-LocalPath([string]$value) {
    if ($value.Length -gt 1024 -or $value -cnotmatch '^[A-Z]:\\') { throw 'invalid' }
    $parts = $value.Substring(3).Split('\')
    foreach ($part in $parts) {
        if (!$part -or $part -eq '.' -or $part -eq '..' -or
            $part -match '[<>:"/|?*\x00-\x1f]' -or $part -match '[. ]$' -or
            $part -match '~[0-9]' -or
            $part -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)') { throw 'invalid' }
    }
    if ([IO.Path]::GetFullPath($value) -cne $value) { throw 'invalid' }
}
$taskAllowed = [int][IO.FileAttributes]::ReadOnly -bor
    [int][IO.FileAttributes]::Hidden -bor [int][IO.FileAttributes]::System -bor
    [int][IO.FileAttributes]::Directory -bor [int][IO.FileAttributes]::Archive -bor
    [int][IO.FileAttributes]::Normal -bor [int][IO.FileAttributes]::Temporary -bor
    [int][IO.FileAttributes]::SparseFile -bor [int][IO.FileAttributes]::Compressed -bor
    [int][IO.FileAttributes]::Encrypted -bor [int][IO.FileAttributes]::NotContentIndexed
while ($null -ne ($taskLine = [Console]::ReadLine())) {
    try {
        if ($taskLine.Length -gt 8192) { throw 'invalid' }
        $taskInput = ConvertFrom-Json -InputObject $taskLine
        $taskKeys = @($taskInput.PSObject.Properties.Name)
        if ($taskKeys.Count -ne 2 -or 'root' -notin $taskKeys -or 'target' -notin $taskKeys -or
            $taskInput.root -isnot [string] -or $taskInput.target -isnot [string]) { throw 'invalid' }
        Test-LocalPath $taskInput.root
        Test-LocalPath $taskInput.target
        if (!$taskInput.target.Equals($taskInput.root, [StringComparison]::OrdinalIgnoreCase) -and
            !$taskInput.target.StartsWith($taskInput.root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'invalid' }
        $taskDrive = [IO.DriveInfo]::new($taskInput.root.Substring(0, 3))
        if (!$taskDrive.IsReady -or $taskDrive.DriveType -ne [IO.DriveType]::Fixed -or
            $taskDrive.DriveFormat -ne 'NTFS') { throw 'invalid' }
        $taskCursor = $taskInput.target.Substring(0, 3)
        $taskParts = @('') + $taskInput.target.Substring(3).Split('\')
        $taskKind = 'directory'
        for ($taskIndex = 0; $taskIndex -lt $taskParts.Count; $taskIndex++) {
            if ($taskIndex -gt 0) { $taskCursor = [IO.Path]::Combine($taskCursor, $taskParts[$taskIndex]) }
            try { $taskAttributes = [IO.File]::GetAttributes($taskCursor) }
            catch [IO.FileNotFoundException] { $taskKind = 'missing'; break }
            catch [IO.DirectoryNotFoundException] { $taskKind = 'missing'; break }
            $taskBits = [int]$taskAttributes
            if (($taskBits -band [int][IO.FileAttributes]::ReparsePoint) -ne 0 -or
                ($taskBits -band (-bnot $taskAllowed)) -ne 0) { throw 'invalid' }
            $taskKind = if (($taskBits -band [int][IO.FileAttributes]::Directory) -ne 0) { 'directory' } else { 'file' }
            if ($taskIndex -lt $taskParts.Count - 1 -and $taskKind -ne 'directory') { throw 'invalid' }
        }
        [Console]::WriteLine((@{ok=$true; kind=$taskKind; format='NTFS'} | ConvertTo-Json -Compress))
    } catch {
        [Console]::WriteLine('{"ok":false,"code":"checkpoint-path-unsafe"}')
    }
}

