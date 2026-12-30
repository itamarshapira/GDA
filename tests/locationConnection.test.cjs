const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, hooks, find, flush, deferred } = require("./testHarness.cjs");

function location(options = {}) {
  let enabled = options.enabled ?? false;
  const calls = [];
  const api = load("src/services/locationSettingsService.js", {
    "react-native": { Platform: { OS: options.os || "android" } },
    "expo-location": {
      hasServicesEnabledAsync: async () => {
        calls.push("check");
        if (options.checkError) throw new Error("Unsupported");
        return enabled;
      },
      enableNetworkProviderAsync: async () => {
        calls.push("prompt");
        if (options.prompt) return options.prompt();
        if (options.reject) throw new Error("Declined / Play Services unavailable");
        enabled = options.enableAfterPrompt ?? true;
      },
    },
  });
  return { ...api, calls };
}

test("Location already ON skips dialog; OFF prompts once and verifies actual state", async () => {
  for (const [options, result, calls] of [
    [{ enabled: true }, true, ["check"]],
    [{}, true, ["check", "prompt", "check"]],
    [{ enableAfterPrompt: false }, false, ["check", "prompt", "check"]],
    [{ reject: true }, false, ["check", "prompt", "check"]],
    [{ checkError: true }, null, ["check"]],
    [{ os: "ios" }, null, []],
  ]) {
    const l = location(options);
    assert.equal(await l.prepareLocationForConnection(), result);
    assert.deepEqual(l.calls, calls);
  }
});

test("Concurrent activation requests share one native dialog; later explicit attempt can retry", async () => {
  const pending = deferred();
  const l = location({ prompt: () => pending.promise });
  const first = l.prepareLocationForConnection();
  const second = l.prepareLocationForConnection();
  assert.equal(first, second);
  await flush();
  assert.equal(l.calls.filter(call => call === "prompt").length, 1);
  pending.reject(new Error("User cancelled"));
  assert.equal(await first, false);
  assert.equal(await second, false);
  await l.prepareLocationForConnection();
  assert.equal(l.calls.filter(call => call === "prompt").length, 2);
});

function navbar(options = {}) {
  const h = hooks(), calls = [], ref = { current: null };
  const l = location(options.location);
  const device = { id: "device-1", name: "FGASD794" };
  const animation = { start: fn => fn?.() };
  const { default: Navbar } = load("src/components/Navbar/Navbar.jsx", {
    react: h.react,
    "react-native": {
      View: "View", Text: "Text", Image: "Image", TouchableOpacity: "Button",
      ActivityIndicator: "Spinner", Modal: "Modal", FlatList: "List",
      Animated: {
        View: "AnimatedView", timing: () => animation,
        Value: class { setValue() {} interpolate() {} },
      },
    },
    "./NavbarStyles": {},
    "@expo/vector-icons": { MaterialCommunityIcons: "Icon" },
    "expo-linear-gradient": { LinearGradient: "Gradient" },
    "../../../assets/wideLogo.png": "logo",
    "../../services/bleService": {
      manager: {
        state: async () => { calls.push("bluetooth"); return options.bluetooth || "PoweredOn"; },
        onDeviceDisconnected: () => ({ remove() {} }),
      },
      scanForFGDevices: options.scan || (async () => { calls.push("scan"); return options.emptyScan ? [] : [device]; }),
      connectToSelectedDevice: async item => { calls.push("connect"); return options.connect ? options.connect(item) : item; },
      disconnectDevice: async () => { calls.push("disconnect"); return true; },
    },
    "../../services/androidService": { requestBlePermissions: async () => {
      calls.push("permissions"); return options.granted !== false;
    } },
    "../../services/locationSettingsService": { prepareLocationForConnection: async () => {
      calls.push("location"); return l.prepareLocationForConnection();
    } },
    "../../services/loginService": {},
  }, {
    __DEV__: !!options.logs,
    console: { log: message => options.logs?.push(message) }, setTimeout: () => 1, clearTimeout() {},
    Date: options.clock || Date,
  });
  const props = {
    onCameraToggle: () => calls.push("toggle"),
    onBleConnected: (_, type) => calls.push(`connected:${type}`),
    onBleDisconnected: () => calls.push("disconnected"),
  };
  const render = () => h.render(() => Navbar(props, ref));
  const pressNavbar = () => {
    const button = find(render(), node => node.type === "Button" && node.children[0]?.props?.size === 40);
    return button.props.onPress();
  };
  render();
  return {
    calls, locationCalls: l.calls, render,
    dashboard: value => { props.dashboardDevice = value ? device : null; render(); },
    logo: () => find(render(), node => node.type === "Button" && node.children[0]?.type === "Image").props.onPress(),
    welcome: () => ref.current.startConnection(),
    pressNavbar,
    select: () => find(render(), node => node.type === "List").props.renderItem({ item: device }).props.onPress(),
    cancel: () => find(render(), node => node.type === "Modal").props.onRequestClose(),
    unmount: h.unmount,
  };
}

// Exercise the real scanner and picker together, with native callbacks and time under test control.
function discovery(options = {}) {
  const scans = [], timers = new Map(), stops = [];
  const ScanMode = { LowLatency: 2 };
  const { scanForFGDevices } = load("src/services/bleService.js", {
    "react-native-ble-plx": { ScanMode, BleManager: class {
      async startDeviceScan(filter, settings, callback) {
        assert.equal(filter, null);
        assert.deepEqual(settings, { scanMode: ScanMode.LowLatency });
        scans.push(callback);
        if (options.startError) throw Error("start failed");
      }
      async stopDeviceScan() {
        stops.push(scans.length);
        await options.stop?.();
      }
    } },
  }, {
    setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; },
    clearTimeout: fn => timers.delete(fn),
  });
  const h = navbar({ scan: scanForFGDevices, connect: options.connect });
  const list = () => find(h.render(), node => node.type === "List").props;
  return {
    ...h, scans, timers, stops,
    visible: () => find(h.render(), node => node.type === "Modal").props.visible,
    devices: () => list().data,
    row: i => list().renderItem({ item: list().data[i] }).props.onPress,
    expire: () => timers.keys().next().value(),
  };
}

const detector = { id: "d", name: "FGASD794" };
const source = { id: "s", name: "fgass123" };

test("Progressive FG discovery filters, deduplicates and waits for native stop before connecting", async () => {
  for (const [index, type] of [[0, "detector"], [1, "source"]]) {
    const stop = deferred(), connection = deferred();
    const h = discovery({ stop: () => stop.promise, connect: () => connection.promise });
    const scan = h.welcome();
    await flush();
    const emit = h.scans[0];
    emit(null, { id: "other", name: "Other" });
    emit(null, { id: "unnamed" });
    assert.equal(h.visible(), false);
    emit(null, detector);
    assert.equal(h.visible(), true);
    assert.deepEqual(h.devices(), [detector]);
    emit(null, { ...detector });
    emit(null, source);
    assert.deepEqual(h.devices(), [detector, source]);
    const select = h.row(index), other = h.row(1 - index);
    const pending = select();
    await other();
    await h.welcome();
    assert.equal(h.visible(), false);
    assert.equal(h.timers.size, 0);
    assert.deepEqual(h.stops, [1]);
    assert(!h.calls.includes("connect"));
    stop.resolve();
    await scan;
    await select();
    await h.pressNavbar();
    assert.equal(h.scans.length, 1);
    assert.equal(h.calls.filter(c => c === "connect").length, 1);
    connection.resolve([detector, source][index]);
    await pending;
    assert(h.calls.includes("connected:" + type));
    h.unmount();
  }
});

test("Cancel waits for stop, ignores stale picker events and old scan callbacks, and unmount stops scanning", async () => {
  const stop = deferred();
  const h = discovery({ stop: () => stop.promise });
  const first = h.welcome();
  await flush();
  h.scans[0](null, detector);
  const staleRow = h.row(0), staleTimeout = h.timers.keys().next().value;
  const back = find(h.render(), n => n.type === "Modal").props.onRequestClose;
  const cancel = back();
  assert.equal(h.timers.size, 0);
  await h.welcome();
  assert.equal(h.scans.length, 1);
  stop.resolve();
  await Promise.all([cancel, first]);
  const second = h.pressNavbar();
  await flush();
  h.scans[1](null, source);
  await staleRow();
  await back();
  h.scans[0](null, detector);
  h.scans[0](Error("late failure"));
  staleTimeout();
  assert.deepEqual(h.devices(), [source]);
  assert.deepEqual(h.stops, [1]);
  assert(!h.calls.includes("connect"));
  h.unmount();
  await second;
  assert.deepEqual(h.stops, [1, 2]);
  assert.equal(h.timers.size, 0);
});

test("Empty 8s scan retries once for 5s, publishes immediately and retains results after timeout", async () => {
  const h = discovery();
  const pending = h.welcome();
  await flush();
  assert.deepEqual([...h.timers.values()], [8000]);
  h.expire();
  await flush();
  assert.deepEqual([...h.timers.values()], [5000]);
  h.scans[1](null, source);
  assert.deepEqual(h.devices(), [source]);
  h.expire();
  await pending;
  assert.equal(h.timers.size, 0);
  assert(h.visible());
  await h.row(0)();
  assert(h.calls.includes("connected:source"));
  assert.deepEqual(h.stops, [1, 2]);
  assert.equal(h.calls.filter(c => c === "permissions").length, 1);
  h.unmount();
});

test("Scan errors, rejected start and failed native stop clear the picker without connecting or retrying", async () => {
  for (const options of [{}, { startError: true }, { stop: async () => { throw Error("stop failed"); } }]) {
    const h = discovery(options);
    const pending = h.welcome();
    await flush();
    if (!options.startError) {
      h.scans[0](null, detector);
      if (options.stop) await h.row(0)();
      else h.scans[0](Error("scan failed"));
    }
    await pending;
    assert.equal(h.timers.size, 0);
    assert.deepEqual(h.stops, [1]);
    assert.equal(h.visible(), false);
    assert(!h.calls.includes("connect"));
    h.unmount();
  }
});

test("Five logo taps within three seconds are scoped to the authenticated dashboard", async () => {
  let now = 0;
  const logs = [];
  const h = navbar({ logs, clock: class extends Date { static now() { return now; } } });
  const tap = count => { for (let i = 0; i < count; i++) h.logo(); };
  const toggles = () => h.calls.filter(call => call === "toggle").length;
  tap(5);
  await h.welcome();
  await h.select();
  tap(5);
  assert.equal(toggles(), 0);
  h.dashboard(true);
  tap(4);
  now = 3001;
  tap(1);
  assert.equal(toggles(), 0);
  now += 3000;
  tap(4);
  assert.equal(toggles(), 1);
  tap(4);
  assert.equal(toggles(), 1);
  h.dashboard(false);
  h.dashboard(true);
  tap(1);
  assert.equal(toggles(), 1);
  tap(4);
  assert.equal(toggles(), 2);
  assert(logs.includes("[AdminMode] Tap sequence expired"));
  assert.deepEqual(logs.filter(line => String(line).startsWith("[AdminMode] Logo tap")).slice(-5),
    [1, 2, 3, 4, 5].map(count => `[AdminMode] Logo tap ${count}/5`));
  h.unmount();
});

test("Mount never prompts; Welcome and Navbar connect use identical ordered checks", async () => {
  for (const entry of ["welcome", "pressNavbar"]) {
    const h = navbar();
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.locationCalls, []);
    await h[entry]();
    assert.deepEqual(h.calls, ["bluetooth", "permissions", "location", "scan"]);
    assert.deepEqual(h.locationCalls, ["check", "prompt", "check"]);
    h.unmount();
  }
});

test("Declined, ineffective, or failed Location activation never prevents existing BLE scan", async () => {
  for (const settings of [{ reject: true }, { enableAfterPrompt: false }, { checkError: true }]) {
    const h = navbar({ location: settings, emptyScan: true });
    await h.welcome();
    assert.equal(h.calls.filter(call => call === "scan").length, 2, "Original empty-scan retry preserved");
    assert.equal(h.calls.filter(call => call === "location").length, 1, "No repeated dialog on retry");
    assert(!h.calls.includes("connected:detector"));
    h.unmount();
  }
});

test("Bluetooth off or denied BLE permissions never reach Location activation", async () => {
  for (const options of [{ bluetooth: "PoweredOff" }, { granted: false }]) {
    const h = navbar(options);
    await h.welcome();
    assert(!h.calls.includes("location"));
    assert(!h.calls.includes("scan"));
    h.unmount();
  }
});

test("Rapid Welcome/Navbar taps cannot overlap dialogs or scans; picker cancel permits retry", async () => {
  const pending = deferred();
  const h = navbar({ location: { prompt: () => pending.promise } });
  const first = h.welcome();
  await flush();
  await h.pressNavbar();
  await h.welcome();
  assert.equal(h.locationCalls.filter(call => call === "prompt").length, 1);
  assert(!h.calls.includes("scan"));
  pending.resolve();
  await first;
  await h.welcome(); // Open picker also blocks duplicate operations.
  assert.equal(h.calls.filter(call => call === "scan").length, 1);
  h.cancel();
  await h.welcome();
  assert.equal(h.calls.filter(call => call === "scan").length, 2);
  h.unmount();
});

test("After selection, Welcome cannot disconnect and Navbar disconnect never checks Location", async () => {
  const h = navbar();
  await h.welcome();
  await h.select();
  assert(h.calls.includes("connected:detector"));
  const before = h.calls.length;
  await h.welcome();
  assert.equal(h.calls.length, before);
  await h.pressNavbar();
  assert.deepEqual(h.calls.slice(before), ["bluetooth", "disconnect", "disconnected"]);
  assert.equal(h.calls.filter(call => call === "location").length, 1);
  h.unmount();
});

test("BLE permission request keeps its existing contract and pairs coarse/fine", async () => {
  let requested;
  const api = load("src/services/androidService.js", {
    "react-native": {
      Platform: { OS: "android" },
      PermissionsAndroid: {
        PERMISSIONS: { BLUETOOTH_SCAN: "scan", BLUETOOTH_CONNECT: "connect", ACCESS_COARSE_LOCATION: "coarse", ACCESS_FINE_LOCATION: "fine" },
        RESULTS: { GRANTED: "granted" },
        requestMultiple: async list => {
          requested = list;
          return Object.fromEntries(list.map(key => [key, "granted"]));
        },
      },
    },
  }, { console: { log() {}, error() {} } });
  assert.equal(await api.requestBlePermissions(), true);
  assert.deepEqual(requested, ["scan", "connect", "coarse", "fine"]);
});

test("Both dashboards share Info data with video; Info tabs no longer own reads or monitors", () => {
  const read = name => fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");
  for (const [dashboard, info, reader] of [
    ["Tabs/Tabs.jsx", "Tabs/DeviceInfo/DeviceInfo.jsx", "readDeviceInformation"],
    ["SourceTabs/SourceTabs.jsx", "SourceTabs/SourceDeviceInfo/SourceDeviceInfo.jsx", "readSourceDeviceInformation"],
  ]) {
    const code = read(`src/components/${dashboard}`);
    assert.match(code, new RegExp(`useDeviceInformation\\(\\s*device,\\s*${reader}\\s*,`));
    assert.match(code, /useWifiSsidDiagnostics\(\s*device,\s*deviceInformation\.info\?\.ssid,?\s*\)/);
    assert.match(code, /<VideoStream[^>]*wifiStatus=\{wifiStatus\}/);
    assert.match(code, /<\w*DeviceInfo \{\.\.\.deviceInformation\}/);
    assert.doesNotMatch(read(`src/components/${info}`), /useWifiSsidDiagnostics|readDeviceInformation|readSourceDeviceInformation/);
  }
  assert.match(read("App.js"), /navbarRef\.current\?\.startConnection\(\)/);
  assert.doesNotMatch(read("App.js"), /enableNetworkProviderAsync|prepareLocationForConnection/);
});
