using System.Runtime.InteropServices;
using System.Text.Json;
using LibreHardwareMonitor.Hardware;
using NvAPIWrapper;
using NvAPIWrapper.Display;
using NvDisplay = NvAPIWrapper.Display.Display;

record SensorRow(string hardware, string label, double value, string type);
record SensorReport(
    IReadOnlyList<SensorRow> temperatures,
    IReadOnlyList<SensorRow> loads,
    IReadOnlyList<SensorRow> clocks,
    double? cpuUsagePercent,
    double? gpuUsagePercent,
    double? cpuTemperatureC,
    double? gpuTemperatureC,
    ulong memoryTotalBytes,
    ulong memoryUsedBytes,
    ulong memoryAvailableBytes);
record ColorResponse(string backend, bool exact, string message, int? level = null);
record NvTarget(string name, int current, int minimum, int defaultLevel, int maximum);
record AmdTarget(int adapterIndex, int displayIndex, string name, int current, int minimum, int defaultLevel, int maximum);
sealed class ColorState
{
    public int Version { get; set; } = 1;
    public ushort[]? GammaRamp { get; set; }
    public List<NvTarget> Nvidia { get; set; } = [];
    public List<AmdTarget> Amd { get; set; } = [];
    public string? ActiveBackend { get; set; }
    public bool NvidiaTouched { get; set; }
    public bool AmdTouched { get; set; }
    public bool GammaApplied { get; set; }
}

static class Program
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private static readonly object ColorLock = new();

    [STAThread]
    static int Main()
    {
        // Newline-delimited JSON protocol: one request per line, one JSON response per line.
        // Diagnostics are returned as JSON, never written as non-JSON stdout noise.
        string? line;
        while ((line = Console.ReadLine()) is not null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            try
            {
                using var request = JsonDocument.Parse(line);
                var response = Handle(request.RootElement);
                Console.WriteLine(JsonSerializer.Serialize(new { ok = true, result = response }, JsonOptions));
            }
            catch (Exception ex)
            {
                Console.WriteLine(JsonSerializer.Serialize(new { ok = false, error = ex.Message }, JsonOptions));
            }
        }
        return 0;
    }

    private static object Handle(JsonElement request)
    {
        var command = request.TryGetProperty("command", out var commandElement) ? commandElement.GetString() : null;
        return command switch
        {
            "sensors.read" => ReadSensors(),
            "color.set" => SetColor(GetInt(request, "level", 50), GetStatePath(request)),
            "color.restore" => RestoreColor(GetStatePath(request)),
            _ => throw new ArgumentException("Unknown sidecar command.")
        };
    }

    private static int GetInt(JsonElement request, string name, int fallback)
    {
        return request.TryGetProperty(name, out var element) && element.TryGetInt32(out var value) ? value : fallback;
    }

    private static string GetStatePath(JsonElement request)
    {
        if (!request.TryGetProperty("statePath", out var element) || element.ValueKind != JsonValueKind.String)
            throw new ArgumentException("statePath is required.");
        var path = Path.GetFullPath(element.GetString()!);
        if (path.Length > 32000) throw new ArgumentException("statePath is too long.");
        return path;
    }

    private static SensorReport ReadSensors()
    {
        var rows = new List<SensorRow>();
        var computer = new Computer { IsCpuEnabled = true, IsGpuEnabled = true, IsMemoryEnabled = true, IsStorageEnabled = false };
        computer.Open();
        try
        {
            foreach (var hardware in computer.Hardware) ReadHardwareTree(hardware, rows);
        }
        finally { computer.Close(); }

        var temperatures = rows.Where(x => x.Type == "Temperature").ToArray();
        var loads = rows.Where(x => x.Type == "Load").ToArray();
        var clocks = rows.Where(x => x.Type == "Clock").ToArray();
        var cpuLoad = loads.Where(x => IsCpu(x.hardware)).OrderByDescending(x => IsTotalLoad(x.label)).Select(x => (double?)x.value).FirstOrDefault();
        var gpuLoad = loads.Where(x => IsGpu(x.hardware)).OrderByDescending(x => IsTotalLoad(x.label)).Select(x => (double?)x.value).FirstOrDefault();
        var cpuTemp = temperatures.Where(x => IsCpu(x.hardware) || IsCpu(x.label)).OrderByDescending(x => IsPackageTemperature(x.label)).Select(x => (double?)x.value).FirstOrDefault();
        var gpuTemp = temperatures.Where(x => IsGpu(x.hardware) || IsGpu(x.label)).Select(x => (double?)x.value).FirstOrDefault();
        var memory = ReadMemory();
        return new SensorReport(temperatures, loads, clocks, cpuLoad, gpuLoad, cpuTemp, gpuTemp,
            memory.Total, memory.Used, memory.Available);
    }

    private static void ReadHardwareTree(IHardware hardware, List<SensorRow> output)
    {
        hardware.Update();
        foreach (var sensor in hardware.Sensors)
        {
            if (!sensor.Value.HasValue || !float.IsFinite(sensor.Value.Value)) continue;
            if (sensor.SensorType is not (SensorType.Temperature or SensorType.Load or SensorType.Clock)) continue;
            output.Add(new SensorRow(hardware.Name, sensor.Name, sensor.Value.Value, sensor.SensorType.ToString()));
        }
        foreach (var child in hardware.SubHardware) ReadHardwareTree(child, output);
    }

    private static bool IsCpu(string value) => value.Contains("cpu", StringComparison.OrdinalIgnoreCase) || value.Contains("processor", StringComparison.OrdinalIgnoreCase);
    private static bool IsGpu(string value) => value.Contains("gpu", StringComparison.OrdinalIgnoreCase) || value.Contains("graphics", StringComparison.OrdinalIgnoreCase) || value.Contains("radeon", StringComparison.OrdinalIgnoreCase) || value.Contains("geforce", StringComparison.OrdinalIgnoreCase) || value.Contains("nvidia", StringComparison.OrdinalIgnoreCase);
    private static bool IsTotalLoad(string value) => value.Contains("total", StringComparison.OrdinalIgnoreCase) || value.Contains("core", StringComparison.OrdinalIgnoreCase) || value.Contains("overall", StringComparison.OrdinalIgnoreCase);
    private static bool IsPackageTemperature(string value) => value.Contains("package", StringComparison.OrdinalIgnoreCase) || value.Contains("tctl", StringComparison.OrdinalIgnoreCase) || value.Contains("die", StringComparison.OrdinalIgnoreCase);

    private static (ulong Total, ulong Used, ulong Available) ReadMemory()
    {
        var status = new MemoryStatusEx { Length = (uint)Marshal.SizeOf<MemoryStatusEx>() };
        if (!GlobalMemoryStatusEx(ref status)) return (0, 0, 0);
        return (status.TotalPhys, status.TotalPhys - status.AvailPhys, status.AvailPhys);
    }

    private static object SetColor(int level, string statePath)
    {
        if (level is < 0 or > 100) throw new ArgumentOutOfRangeException(nameof(level), "level must be between 0 and 100.");
        lock (ColorLock)
        {
            var state = LoadOrCreateColorState(statePath);
            if (state.Nvidia.Count > 0)
            {
                state.NvidiaTouched = true; SaveState(statePath, state);
                if (TrySetNvidia(state.Nvidia, level))
                {
                    state.ActiveBackend = "nvidia"; state.GammaApplied = false; SaveState(statePath, state);
                    return new ColorResponse("nvidia", true, "NVIDIA Digital Vibrance was changed through NvAPIWrapper.", level);
                }
                state.NvidiaTouched = false; SaveState(statePath, state);
            }
            if (state.Amd.Count > 0)
            {
                state.AmdTouched = true; SaveState(statePath, state);
                if (TrySetAmd(state.Amd, level))
                {
                    state.ActiveBackend = "amd"; state.GammaApplied = false; SaveState(statePath, state);
                    return new ColorResponse("amd", true, "AMD display saturation was changed through ADL.", level);
                }
                state.AmdTouched = false; SaveState(statePath, state);
            }
            if (state.GammaRamp is null) state.GammaRamp = ReadRamp();
            state.ActiveBackend = "gamma-approx"; state.GammaApplied = true;
            SaveState(statePath, state); // Persist rollback before touching the LUT.
            ApplyGammaApproximation(state.GammaRamp, level);
            return new ColorResponse("gamma-approx", false, "Vendor saturation APIs were unavailable; approximate Windows gamma LUT applied, not true Digital Vibrance.", level);
        }
    }

    private static ColorState LoadOrCreateColorState(string statePath)
    {
        if (File.Exists(statePath))
        {
            var existing = JsonSerializer.Deserialize<ColorState>(File.ReadAllText(statePath), JsonOptions)
                ?? throw new InvalidDataException("Color backup is malformed.");
            if (existing.Version != 1) throw new InvalidDataException("Unsupported color backup version.");
            return existing;
        }

        var state = new ColorState();
        try { state.Nvidia = ReadNvidiaTargets(); } catch { state.Nvidia = []; }
        try { state.Amd = ReadAmdTargets(); } catch { state.Amd = []; }
        Directory.CreateDirectory(Path.GetDirectoryName(statePath)!);
        SaveState(statePath, state); // The before-image exists before any color change.
        return state;
    }

    private static void SaveState(string statePath, ColorState state)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(statePath)!);
        var temp = statePath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(state, JsonOptions));
        File.Move(temp, statePath, true);
    }

    private static List<NvTarget> ReadNvidiaTargets()
    {
        var result = new List<NvTarget>();
        var initialized = false;
        try
        {
            NVIDIA.Initialize(); initialized = true;
            foreach (var display in NvDisplay.GetDisplays())
            {
                try
                {
                    var dvc = display.DigitalVibranceControl;
                    if (dvc.MaximumLevel <= dvc.MinimumLevel) continue;
                    result.Add(new NvTarget(display.Name, dvc.CurrentLevel, dvc.MinimumLevel, dvc.DefaultLevel, dvc.MaximumLevel));
                }
                catch { /* A display can exist without DVC support. */ }
            }
        }
        finally { if (initialized) NVIDIA.Unload(); }
        return result;
    }

    private static bool TrySetNvidia(IReadOnlyList<NvTarget> saved, int level)
    {
        if (saved.Count == 0) return false;
        var applied = 0; var initialized = false;
        try
        {
            NVIDIA.Initialize(); initialized = true;
            var displays = NvDisplay.GetDisplays().ToDictionary(x => x.Name, StringComparer.OrdinalIgnoreCase);
            foreach (var original in saved)
            {
                if (!displays.TryGetValue(original.name, out var display)) continue;
                var target = MapPercent(level, original.minimum, original.defaultLevel, original.maximum);
                display.DigitalVibranceControl.CurrentLevel = target;
                if (display.DigitalVibranceControl.CurrentLevel == target) applied++;
            }
        }
        catch { return false; }
        finally { if (initialized) NVIDIA.Unload(); }
        return applied > 0;
    }

    private static List<AmdTarget> ReadAmdTargets()
    {
        var result = new List<AmdTarget>();
        if (!OperatingSystem.IsWindows()) return result;
        var created = false;
        try
        {
            if (Adl.MainControlCreate(Adl.Alloc, 1) != 0) return result;
            created = true;
            var count = 0;
            if (Adl.AdapterNumberOfAdaptersGet(ref count) != 0 || count is <= 0 or > 64) return result;
            var size = Marshal.SizeOf<Adl.AdapterInfo>();
            var adaptersBuffer = Marshal.AllocHGlobal(size * count);
            try
            {
                for (var i = 0; i < count; i++)
                {
                    var slot = IntPtr.Add(adaptersBuffer, i * size);
                    var adapter = new Adl.AdapterInfo { Size = size };
                    Marshal.StructureToPtr(adapter, slot, false);
                }
                if (Adl.AdapterInfoGet(adaptersBuffer, size * count) != 0) return result;
                for (var i = 0; i < count; i++)
                {
                    var adapter = Marshal.PtrToStructure<Adl.AdapterInfo>(IntPtr.Add(adaptersBuffer, i * size));
                    if (adapter.Present == 0 || adapter.VendorId != 0x1002) continue;
                    var displayCount = 0;
                    if (Adl.DisplayInfoGet(adapter.AdapterIndex, ref displayCount, out var displayPtr, 0) != 0 || displayPtr == IntPtr.Zero || displayCount is <= 0 or > 64) continue;
                    try
                    {
                        var displaySize = Marshal.SizeOf<Adl.DisplayInfo>();
                        for (var j = 0; j < displayCount; j++)
                        {
                            var info = Marshal.PtrToStructure<Adl.DisplayInfo>(IntPtr.Add(displayPtr, j * displaySize));
                            const int connectedAndMapped = 0x1 | 0x2;
                            if ((info.DisplayInfoValue & connectedAndMapped) != connectedAndMapped) continue;
                            var current = 0; var defaultValue = 0; var minimum = 0; var maximum = 0; var step = 0;
                            if (Adl.DisplayColorGet(adapter.AdapterIndex, info.DisplayControllerIndex, Adl.DisplayColorSaturation,
                                    ref current, ref defaultValue, ref minimum, ref maximum, ref step) != 0 || maximum <= minimum) continue;
                            result.Add(new AmdTarget(adapter.AdapterIndex, info.DisplayControllerIndex,
                                string.IsNullOrWhiteSpace(info.DisplayName) ? $"AMD display {adapter.AdapterIndex}:{info.DisplayControllerIndex}" : info.DisplayName,
                                current, minimum, defaultValue, maximum));
                        }
                    }
                    finally { Marshal.FreeCoTaskMem(displayPtr); }
                }
            }
            finally { Marshal.FreeHGlobal(adaptersBuffer); }
        }
        finally { if (created) Adl.MainControlDestroy(); }
        return result;
    }

    private static bool TrySetAmd(IReadOnlyList<AmdTarget> saved, int level)
    {
        if (saved.Count == 0 || !OperatingSystem.IsWindows()) return false;
        var created = false; var applied = 0;
        try
        {
            if (Adl.MainControlCreate(Adl.Alloc, 1) != 0) return false;
            created = true;
            foreach (var target in saved)
            {
                var value = MapPercent(level, target.minimum, target.defaultLevel, target.maximum);
                if (Adl.DisplayColorSet(target.adapterIndex, target.displayIndex, Adl.DisplayColorSaturation, value) != 0) continue;
                applied++;
            }
        }
        catch { return false; }
        finally { if (created) Adl.MainControlDestroy(); }
        return applied > 0;
    }

    private static int MapPercent(int value, int minimum, int defaultValue, int maximum)
    {
        defaultValue = Math.Clamp(defaultValue, minimum, maximum);
        if (value <= 50) return minimum + (int)Math.Round((defaultValue - minimum) * (value / 50d));
        return defaultValue + (int)Math.Round((maximum - defaultValue) * ((value - 50) / 50d));
    }

    private static object RestoreColor(string statePath)
    {
        lock (ColorLock)
        {
            if (!File.Exists(statePath)) return new { restored = false, message = "No color state was saved." };
            var state = JsonSerializer.Deserialize<ColorState>(File.ReadAllText(statePath), JsonOptions)
                ?? throw new InvalidDataException("Color backup is malformed.");
            var restoreNvidia = state.NvidiaTouched || state.ActiveBackend == "nvidia";
            var restoreAmd = state.AmdTouched || state.ActiveBackend == "amd";
            var restoredNvidia = !restoreNvidia || RestoreNvidia(state.Nvidia);
            var restoredAmd = !restoreAmd || RestoreAmd(state.Amd);
            var restoredGamma = !state.GammaApplied || state.GammaRamp is null || WriteRamp(state.GammaRamp);
            if (!restoredNvidia || !restoredAmd || !restoredGamma)
                throw new InvalidOperationException("One or more original display color settings could not be restored. The backup file was kept.");
            File.Delete(statePath);
            return new { restored = true, message = "Original vendor color controls and gamma state were restored." };
        }
    }

    private static bool RestoreNvidia(IReadOnlyList<NvTarget> values)
    {
        if (values.Count == 0) return true;
        var initialized = false; var ok = 0;
        try
        {
            NVIDIA.Initialize(); initialized = true;
            var displays = NvDisplay.GetDisplays().ToDictionary(x => x.Name, StringComparer.OrdinalIgnoreCase);
            foreach (var saved in values)
            {
                if (!displays.TryGetValue(saved.name, out var display)) continue;
                display.DigitalVibranceControl.CurrentLevel = saved.current; ok++;
            }
        }
        catch { return false; }
        finally { if (initialized) NVIDIA.Unload(); }
        return ok == values.Count;
    }

    private static bool RestoreAmd(IReadOnlyList<AmdTarget> values)
    {
        if (values.Count == 0) return true;
        var created = false; var ok = 0;
        try
        {
            if (Adl.MainControlCreate(Adl.Alloc, 1) != 0) return false;
            created = true;
            foreach (var saved in values)
                if (Adl.DisplayColorSet(saved.adapterIndex, saved.displayIndex, Adl.DisplayColorSaturation, saved.current) == 0) ok++;
        }
        catch { return false; }
        finally { if (created) Adl.MainControlDestroy(); }
        return ok == values.Count;
    }

    private static void ApplyGammaApproximation(ushort[] baseline, int level)
    {
        if (baseline.Length != 768) throw new InvalidDataException("Invalid gamma ramp length.");
        var strength = (level - 50) / 100f;
        var next = new ushort[768];
        for (var channel = 0; channel < 3; channel++)
        for (var i = 0; i < 256; i++)
        {
            var input = baseline[channel * 256 + i] / 65535f;
            var exponent = Math.Clamp(1f - strength * 0.55f, 0.65f, 1.35f);
            next[channel * 256 + i] = (ushort)Math.Clamp(Math.Round(Math.Pow(input, exponent) * 65535), 0, 65535);
        }
        if (!WriteRamp(next)) throw new InvalidOperationException("SetDeviceGammaRamp failed; display/driver may not support LUT control.");
    }

    private static ushort[] ReadRamp()
    {
        var ramp = new ushort[768]; var dc = GetDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) throw new InvalidOperationException("GetDC failed.");
        try { if (!GetDeviceGammaRamp(dc, ramp)) throw new InvalidOperationException("GetDeviceGammaRamp failed."); }
        finally { ReleaseDC(IntPtr.Zero, dc); }
        return ramp;
    }

    private static bool WriteRamp(ushort[] ramp)
    {
        var dc = GetDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) return false;
        try { return SetDeviceGammaRamp(dc, ramp); }
        finally { ReleaseDC(IntPtr.Zero, dc); }
    }

    [StructLayout(LayoutKind.Sequential)] private struct MemoryStatusEx
    {
        public uint Length, MemoryLoad;
        public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual, AvailExtendedVirtual;
    }
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx buffer);
    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GetDeviceGammaRamp(IntPtr dc, [Out] ushort[] ramp);
    [DllImport("gdi32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool SetDeviceGammaRamp(IntPtr dc, [In] ushort[] ramp);

    private static class Adl
    {
        public const int DisplayColorSaturation = 1 << 2;
        private const string Dll = "atiadlxx.dll";
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate IntPtr AllocCallback(int size);
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public struct AdapterInfo
        {
            public int Size, AdapterIndex;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Udid;
            public int BusNumber, DeviceNumber, FunctionNumber, VendorId;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string AdapterName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string DisplayName;
            public int Present, Exist;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string DriverPath;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string DriverPathExt;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string PnpString;
            public int OsDisplayIndex;
        }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public struct DisplayId { public int LogicalIndex, PhysicalIndex, LogicalAdapterIndex, PhysicalAdapterIndex; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public struct DisplayInfo
        {
            public DisplayId Id;
            public int DisplayControllerIndex;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string DisplayName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string ManufacturerName;
            public int DisplayType, OutputType, Connector, InfoMask, InfoValue;
        }
        public static readonly AllocCallback Alloc = size => Marshal.AllocCoTaskMem(size);
        [DllImport(Dll, EntryPoint = "ADL_Main_Control_Create", CallingConvention = CallingConvention.StdCall)] public static extern int MainControlCreate(AllocCallback callback, int connectedOnly);
        [DllImport(Dll, EntryPoint = "ADL_Main_Control_Destroy", CallingConvention = CallingConvention.StdCall)] public static extern int MainControlDestroy();
        [DllImport(Dll, EntryPoint = "ADL_Adapter_NumberOfAdapters_Get", CallingConvention = CallingConvention.StdCall)] public static extern int AdapterNumberOfAdaptersGet(ref int count);
        [DllImport(Dll, EntryPoint = "ADL_Adapter_AdapterInfo_Get", CallingConvention = CallingConvention.StdCall)] public static extern int AdapterInfoGet(IntPtr info, int inputSize);
        [DllImport(Dll, EntryPoint = "ADL_Display_DisplayInfo_Get", CallingConvention = CallingConvention.StdCall)] public static extern int DisplayInfoGet(int adapterIndex, ref int displayCount, out IntPtr displayInfo, int forceDetect);
        [DllImport(Dll, EntryPoint = "ADL_Display_Color_Get", CallingConvention = CallingConvention.StdCall)] public static extern int DisplayColorGet(int adapterIndex, int displayIndex, int colorType, ref int current, ref int defaultValue, ref int minimum, ref int maximum, ref int step);
        [DllImport(Dll, EntryPoint = "ADL_Display_Color_Set", CallingConvention = CallingConvention.StdCall)] public static extern int DisplayColorSet(int adapterIndex, int displayIndex, int colorType, int current);
    }
}
