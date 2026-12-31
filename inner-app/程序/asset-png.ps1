param([Parameter(Mandatory=$true)][string]$File,[ValidateSet('image','alpha')][string]$Mode)
$ErrorActionPreference='Stop'
# Only load the platform drawing assembly. Compiling inline C# writes temporary
# assemblies via legacy code pages and fails on some localized Windows paths.
Add-Type -AssemblyName System.Drawing
$format=[Drawing.Imaging.PixelFormat]::Format32bppArgb
$im=[Drawing.Bitmap]::new($File)
try {
  if ([long]$im.Width * $im.Height -gt 32000000) { throw 'Invalid image size' }
  $copy=[Drawing.Bitmap]::new($im.Width,$im.Height,$format)
  try {
    $g=[Drawing.Graphics]::FromImage($copy)
    try {
      $g.CompositingMode=[Drawing.Drawing2D.CompositingMode]::SourceCopy
      $g.DrawImageUnscaled($im,0,0)
    } finally { $g.Dispose() }
    if ($Mode -eq 'alpha') {
      # BGRA, 4 bytes/pixel. Latin-1 preserves a one-to-one mapping to bytes.
      # Inspect only the alpha of each pixel, even for an inverted stride.
      $bounds=[Drawing.Rectangle]::new(0,0,$copy.Width,$copy.Height)
      $bits=$copy.LockBits($bounds,[Drawing.Imaging.ImageLockMode]::ReadOnly,$format)
      try {
        $clear=$false
        $visible=$false
        $encoding=[Text.Encoding]::GetEncoding(28591)
        $row=[byte[]]::new($copy.Width * 4)
        $opaqueRow=[regex]::new('(?s)\A(?:...[^\x00])*\z')
        $emptyRow=[regex]::new('(?s)\A(?:...\x00)*\z')
        for ($y=0; $y -lt $copy.Height; $y++) {
          $pos=[IntPtr]::Add($bits.Scan0,$y * $bits.Stride)
          [Runtime.InteropServices.Marshal]::Copy($pos,$row,0,$row.Length)
          $bytes=$encoding.GetString($row)
          if (!$clear -and !$opaqueRow.IsMatch($bytes)) { $clear=$true }
          if (!$visible -and !$emptyRow.IsMatch($bytes)) { $visible=$true }
          if ($clear -and $visible) { break }
        }
        if (!$clear -or !$visible) { throw 'Invalid alpha' }
      } finally { $copy.UnlockBits($bits) }
    }
  } finally { $copy.Dispose() }
  [Console]::Write('{"width":'+$im.Width+',"height":'+$im.Height+'}')
} finally { $im.Dispose() }
