// Simulated GATT traffic. Only the detector can establish reconfiguration timing.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load, hooks, find, flush, deferred } = require("./testHarness.cjs");

const quiet = { log() {}, warn() {}, error() {} };
const uuids = load("src/services/bleUuidLabels.js", {});
const ble = load("src/services/bleService.js", {
  "react-native-ble-plx": { BleManager: class {} },
}, { console: quiet, Buffer });
const settings = load("src/services/deviceSettingsService.js", {
  "./bleUuidLabels": uuids, "./bleService": ble,
}, { console: quiet });

const service = "1b7e8251-2877-41c3-b46e-cf057c562024";
const ids = Array.from({ length: 7 }, (_, i) => "889bf2a8-f93f-4481-a67e-3b2f4a07890" + (i + 1));
function detector() {
  const values = [500, 250, 100, 10, 5, 1, 0];
  const writes = [], reads = [];
  const device = {
    async readCharacteristicForService(uuid, id) {
      reads.push([uuid, id]);
      const value = values[ids.indexOf(id)];
      if (value === null) return null;
      const bytes = Buffer.alloc(2);
      bytes.writeUInt16BE(value);
      return { value: bytes.toString("base64") };
    },
    async writeCharacteristicWithResponseForService(uuid, id, payload) {
      writes.push([uuid, id, Buffer.from(payload, "base64").toString("hex")]);
    },
  };
  return { device, values, writes, reads };
}

test("Detector service retains UInt8 writes and UInt16 BE gas reads, including Methane zero", async () => {
  const { device, writes, values } = detector();
  assert.deepEqual(settings.GAS_TYPE_MAP, { 0: "Methane", 1: "Propane", 2: "Butane" });
  for (const gas of [0, 1, 2]) {
    values[6] = gas;
    assert.equal(await settings.readGasType(device), gas);
    assert.equal(await settings.writeGasType(device, gas), true);
    assert.deepEqual(writes.at(-1), [service, ids[6], "0" + gas]);
  }
  device.readCharacteristicForService = async () => ({ value: "AQ==" });
  assert.equal(await settings.readGasType(device), null);
});

function screen(device, waitForGasReconfiguration) {
  let h = hooks();
  // Preserve the loaded module across a fresh component instance.
  const react = {
    ...h.react,
    useEffect: (...args) => h.react.useEffect(...args),
    useState: (...args) => h.react.useState(...args),
    useRef: (...args) => h.react.useRef(...args),
  };
  const Settings = load("src/components/Tabs/DeviceSettings/DeviceSettings.jsx", {
    react,
    "react-native": {
      StyleSheet: { create: value => value }, Platform: { OS: "android" },
      ScrollView: "Scroll", View: "View", Text: "Text", TouchableOpacity: "Button",
      TextInput: "Input", ActivityIndicator: "Spinner", KeyboardAvoidingView: "Keyboard",
    },
    "@react-native-picker/picker": { Picker: "Picker" },
    "../../../services/deviceSettingsService": settings,
  }, { console: quiet }).default;
  const render = () => h.render(() => Settings({ device, waitForGasReconfiguration }));
  const all = type => {
    const items = [];
    find(render(), node => {
      if (node.type === type) items.push(node);
      return false;
    });
    return items;
  };
  render();
  return {
    unmount: () => h.unmount(), all,
    remount() {
      h.unmount();
      h = hooks();
      render();
    },
    text: () => all("Text").map(item => item.children.join("")).join(" "),
    gas: () => all("Button").find(item => item.props.accessibilityLabel === "Save Gas Type")?.props,
    picker: () => all("Picker")[0]?.props,
    inputs: () => all("Input").map(node => node.props.value),
    inspect: () => all("Button").find(item => item.children[0]?.children.includes("Read settings again")).props,
    replace: next => { device = next; render(); },
  };
}

test("Selection alone never writes, and a missing readiness mechanism cannot start a gas change", async () => {
  const d = detector(), ui = screen(d.device);
  await flush();
  assert.deepEqual(d.reads, ids.map(id => [service, id]));
  assert.deepEqual(ui.inputs(), d.values.slice(0, 6).map(String));
  ui.picker().onValueChange(2);
  assert.equal(ui.picker().selectedValue, 2);
  assert.match(ui.text(), /Last read Methane/);
  assert(ui.gas().disabled);
  await ui.gas().onPress();
  assert.equal(d.writes.length, 0);
  ui.unmount();
});

test("Only a simulated readiness signal releases the seven reads and synchronizes all drafts", async () => {
  const d = detector(), ready = deferred();
  const ui = screen(d.device, () => ready.promise);
  await flush();
  assert(ui.gas().disabled);
  ui.all("Input")[0].props.onChangeText("999");
  ui.picker().onValueChange(1);
  assert.equal(d.writes.length, 0);
  const gas = ui.gas(), numeric = ui.all("Button")[0].props;
  assert(!gas.disabled);
  const saving = gas.onPress();
  await gas.onPress();
  await numeric.onPress();
  await flush();
  assert.deepEqual(d.writes, [[service, ids[6], "01"]]);
  assert.equal(d.reads.length, 7);
  assert(ui.all("Spinner").length);
  assert(ui.all("Button").every(item => item.props.disabled));
  assert(ui.all("Input").every(item => !item.props.editable));
  assert.equal(ui.picker().enabled, false);
  assert.match(ui.text(), /Last read Methane/);
  d.values.splice(0, 7, 900, 80, 50, 7, 0, 8, 1);
  ready.resolve(true);
  await saving;
  assert.deepEqual(d.reads.slice(7), ids.map(id => [service, id]));
  assert.deepEqual(ui.inputs(), ["900", "80", "50", "7", "0", "8"]);
  assert.equal(ui.picker().selectedValue, 1);
  assert.match(ui.text(), /Last read Propane/);
  assert(ui.gas().disabled);
  assert.equal(d.writes.length, 1);
  ui.unmount();
});

test("A rejected BLE write does not trigger readiness or silently confirm the requested gas", async () => {
  const d = detector();
  let waits = 0;
  const ui = screen(d.device, async () => { waits++; return true; });
  await flush();
  d.device.writeCharacteristicWithResponseForService = async () => { throw Error("BLE"); };
  ui.picker().onValueChange(2);
  await ui.gas().onPress();
  assert.match(ui.text(), /write failed/);
  assert.match(ui.text(), /Last read Methane/);
  assert.equal(d.reads.length, 7);
  assert.equal(waits, 0);
  ui.unmount();
});

test("Mismatched readback replaces the draft with the detector gas and reports the discrepancy", async () => {
  const d = detector(), ui = screen(d.device, async () => true);
  await flush();
  ui.picker().onValueChange(2);
  await ui.gas().onPress();
  assert.match(ui.text(), /Requested Butane. Detector returned Methane/);
  assert.equal(ui.picker().selectedValue, 0);
  assert.equal(d.writes.length, 1);
  ui.unmount();
});

test("Partial refresh invalidates missing fields and allows a read-only retry", async () => {
  const d = detector(), ui = screen(d.device, async () => true);
  await flush();
  ui.picker().onValueChange(2);
  d.values[1] = d.values[6] = null;
  await ui.gas().onPress();
  assert.match(ui.text(), /Failed to read Alarm Level, Gas Type/);
  assert(!ui.inputs().includes("250"));
  assert.equal(ui.picker(), undefined);
  assert(ui.all("Input").every(item => !item.props.editable));
  d.values[1] = 85;
  d.values[6] = 2;
  await ui.inspect().onPress();
  await flush();
  assert.equal(ui.inputs()[1], "85");
  assert.equal(ui.picker().selectedValue, 2);
  assert.equal(d.writes.length, 1);
  assert(!ui.all("Button")[0].props.disabled);
  ui.unmount();
});

test("Unverified readiness does not trigger reads or permit conflicting writes", async () => {
  const d = detector(), ui = screen(d.device, async () => false);
  await flush();
  ui.picker().onValueChange(1);
  await ui.gas().onPress();
  assert.match(ui.text(), /could not be verified/);
  assert.equal(d.reads.length, 7);
  assert(ui.all("Button").every(item => item.props.disabled));
  ui.unmount();
});

test("Gas Save cannot race a numeric write and its readback", async () => {
  const d = detector(), ui = screen(d.device, async () => true);
  await flush();
  ui.picker().onValueChange(1);
  const gas = ui.gas();
  const pending = ui.all("Button")[0].props.onPress();
  await gas.onPress();
  await pending;
  assert.deepEqual(d.writes, [[service, ids[0], "01f4"]]);
  assert.equal(d.reads.length, 8);
  ui.unmount();
});

test("Reopening Settings during reconfiguration joins the pending change, with one refresh", async () => {
  const d = detector(), ready = deferred();
  d.values[6] = 1;
  const ui = screen(d.device, () => ready.promise);
  await flush();
  ui.picker().onValueChange(0);
  const saving = ui.gas().onPress();
  ui.remount();
  await flush();
  assert.equal(d.reads.length, 7);
  assert.equal(ui.gas(), undefined);
  d.values[6] = 0;
  ready.resolve(true);
  await saving;
  await flush();
  assert.equal(d.reads.length, 14);
  assert.equal(ui.picker()?.selectedValue, 0, ui.text());
  assert.deepEqual(d.writes, [[service, ids[6], "00"]]);
  ui.unmount();
});

test("A late readiness result from another detector cannot publish or restart its reads", async () => {
  const old = detector(), current = detector(), ready = deferred();
  const ui = screen(old.device, () => ready.promise);
  await flush();
  ui.picker().onValueChange(1);
  const saving = ui.gas().onPress();
  current.values[6] = 2;
  ui.replace(current.device);
  await flush();
  ready.resolve(true);
  await saving;
  assert.equal(old.reads.length, 7);
  assert.equal(current.reads.length, 7);
  assert.equal(ui.picker().selectedValue, 2);
  assert.equal(current.writes.length, 0);
  ui.unmount();
});
