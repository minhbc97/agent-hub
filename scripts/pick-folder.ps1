param(
  [ValidateSet('folder', 'file')]
  [string]$Mode = 'folder',
  [string]$InitialDir = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;

[ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IFileOpenDialog
{
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes();
    void SetFileTypeIndex();
    void GetFileTypeIndex();
    void Advise();
    void Unadvise();
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder();
    void GetCurrentSelection();
    void SetFileName();
    void GetFileName();
    void SetTitle();
    void SetOkButtonLabel();
    void SetFileNameLabel();
    void GetResult(out IShellItem item);
    void AddPlace();
    void SetDefaultExtension();
    void Close();
    void SetClientGuid();
    void ClearClientData();
    void SetFilter();
    void GetResults();
    void GetSelectedItems();
}

[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItem
{
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint nameType, out IntPtr name);
    void GetAttributes();
    void Compare();
}

public static class PathPicker
{
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
        string pszPath,
        IntPtr pbc,
        [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
        out IShellItem ppv);

    public static string Pick(bool isFile, string initialDir)
    {
        var type = Type.GetTypeFromCLSID(new Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7"));
        var dialog = (IFileOpenDialog)Activator.CreateInstance(type);
        try
        {
            uint options;
            dialog.GetOptions(out options);
            // 0x40 = FOS_FORCEFILESYSTEM, 0x20 = FOS_PICKFOLDERS, 0x1000 = FOS_FILEMUSTEXIST
            dialog.SetOptions(isFile ? (options | 0x40 | 0x1000) : (options | 0x20 | 0x40));

            if (!string.IsNullOrWhiteSpace(initialDir) && Directory.Exists(initialDir))
            {
                IShellItem initialItem;
                int hr = SHCreateItemFromParsingName(
                    Path.GetFullPath(initialDir),
                    IntPtr.Zero,
                    new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),
                    out initialItem);
                if (hr == 0 && initialItem != null)
                {
                    try { dialog.SetFolder(initialItem); }
                    finally { Marshal.ReleaseComObject(initialItem); }
                }
            }

            int result = dialog.Show(IntPtr.Zero);
            if (result == unchecked((int)0x800704C7)) return null; // User cancelled.
            Marshal.ThrowExceptionForHR(result);

            IShellItem item;
            dialog.GetResult(out item);
            try
            {
                IntPtr name;
                item.GetDisplayName(0x80058000, out name); // SIGDN_FILESYSPATH
                try { return Marshal.PtrToStringUni(name); }
                finally { Marshal.FreeCoTaskMem(name); }
            }
            finally { Marshal.ReleaseComObject(item); }
        }
        finally { Marshal.ReleaseComObject(dialog); }
    }
}
'@

$path = [PathPicker]::Pick($Mode -eq 'file', $InitialDir)
if ($path) { [Console]::Out.Write($path) }
