Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$native = Add-Type -PassThru -Name Native -Namespace ClipboardImages -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();'

function Get-ClipboardPng {
    $data = [Windows.Forms.Clipboard]::GetDataObject()

    # Office copies come with a picture of the text, which should still paste as text.
    if (-not $data -or $data.GetDataPresent('UnicodeText')) { return }

    $png = $data.GetData('PNG')
    if ($png -is [IO.MemoryStream]) { return [Convert]::ToBase64String($png.ToArray()) }

    $image = [Windows.Forms.Clipboard]::GetImage()
    if (-not $image) { return }
    $stream = New-Object IO.MemoryStream
    $image.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
    $image.Dispose()
    [Convert]::ToBase64String($stream.ToArray())
}

$last = $null
$ticks = 0
while ($true) {
    $sequence = $native::GetClipboardSequenceNumber()
    if ($sequence -ne $last) {
        # Throws while another program holds the clipboard, so it is retried on the next tick.
        try {
            $png = Get-ClipboardPng
            $last = $sequence
            if ($png) { [Console]::Out.WriteLine($png) }
        } catch [Runtime.InteropServices.ExternalException] { }
    }

    # Writing to the closed pipe is how this process notices that the service stopped.
    if (++$ticks % 20 -eq 0) { [Console]::Out.WriteLine() }
    Start-Sleep -Milliseconds 250
}
