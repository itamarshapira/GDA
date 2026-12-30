// Simulate the camera page and run the actual injected WebView scripts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { load, hooks, find, flush, deferred } = require("./testHarness.cjs");

const native = {
  StyleSheet: { create: styles => styles }, View: "View", Text: "Text",
  TouchableOpacity: "Button", ActivityIndicator: "Spinner", Switch: "Switch",
};
const icons = { MaterialCommunityIcons: "Icon" };
const quiet = { log() {}, warn() {} };
const button = (tree, label) => find(tree, node =>
  node.type === "Button" && find(node, child => child.children.includes(label)));

function camera(dev = false, mediaProps) {
  const logs = [];
  const h = hooks(), video = hooks(), timers = new Map();
  const toggle = { current: null }, alerts = [];
  const wifiStatus = { status: "matched" };
  const globals = {
    __DEV__: dev,
    console: { ...quiet, log: (...args) => logs.push(JSON.stringify(args)) },
    Date: class extends Date { static now() { return 1000; } },
    setTimeout: (fn, ms) => { timers.set(ms, fn); return fn; },
    clearTimeout: fn => {
      for (const [ms, callback] of timers) if (fn === callback) timers.delete(ms);
    },
  };
  const useZoom = load("src/hooks/useCameraZoom.js", { react: h.react }, globals).default;
  const Control = load("src/components/Video/CameraZoomControl.jsx", {
    react: h.react, "react-native": native, "@expo/vector-icons": icons,
  }).default;
  const Video = load("src/components/Video/VideoStream.jsx", {
    react: video.react, "react-native": { ...native, Alert: { alert: (...args) => alerts.push(args) } }, "@expo/vector-icons": icons,
    "react-native-webview": { WebView: "WebView" },
    "react-native-android-open-settings": {}, "expo-linear-gradient": {},
  }, globals).default;

  const calls = [], config = { FOV: "100", Width: 1280, Other: { keep: true } };
  const post = deferred();
  let web, frames = 20, sample;
  const page = {
    AbortController, URL, Date: globals.Date,
    location: {}, performance: { getEntriesByType: () => [{ responseStatus: 200 }] },
    window: { ReactNativeWebView: { postMessage: data => web.onMessage({ nativeEvent: { data, url: web.source.uri } }) } },
    document: { getElementById: id => id === "player" && ({
      getVideoPlaybackQuality: () => ({ totalVideoFrames: frames }),
    }) },
    setInterval: (fn, ms) => { assert.equal(ms, 500); sample = fn; return fn; },
    clearInterval: fn => { if (fn === sample) sample = undefined; },
    fetch: async (url, options = {}) => {
      calls.push({ url, ...options });
      if (options.method === "POST") return post.promise;
      return { ok: true, json: async () => ({ Media: { Video: config } }) };
    },
  };
  const render = () => {
    const zoom = h.render(() => useZoom(wifiStatus, "Detector", undefined, toggle));
    const tree = video.render(() => Video({
      cameraMode: zoom.cameraMode,
      wifiStatus, zoomRequest: zoom.zoomRequest, onZoomResult: zoom.handleZoomResult,
    }));
    web = find(tree, node => node.type === "WebView").props;
    page.location.href = web.source.uri;
    web.ref.current = { injectJavaScript: code => vm.runInNewContext(code, page) };
    const controls = Control(mediaProps ? mediaProps(zoom) : zoom.zoomControls);
    return {
      ...zoom, web, controls, badge: button(tree, "ADMIN")?.props,
      card: tree.children[0].props.style,
      transition: find(tree, n => n.type === "Text" && n.children[0]?.startsWith?.("Switching to"))?.children[0],
      refresh: find(tree, node => node.type === "Button" && node.children[0]?.props?.name === "refresh").props.onPress,
      axis: index => find(controls, node => node.type === "Switch" &&
        node.props.accessibilityLabel === (index ? "Vertical Flip" : "Horizontal Flip"))?.props,
      save: button(controls, "Save")?.props,
      inButton: button(controls, "ZOOM IN").props, outButton: button(controls, "ZOOM OUT").props,
    };
  };
  render();
  render().web.onLoadEnd();
  render();
  return {
    render, wifiStatus, timers, calls, config, post, toggle, alerts, page, logs,
    frame: count => { frames = count; sample(); },
    sampling: () => !!sample,
    confirm: fov => post.resolve({ ok: true, json: async () => ({ Media: { Video: { FOV: fov } } }) }),
    unmount: () => { h.unmount(); video.unmount(); },
  };
}

const normalUrl = "http://10.42.0.1/live.html";
const adminUrl = "http://10.42.0.1/admin/live.html";

test("Admin warm-up alone can verify the player via Android origin-only messages", async () => {
  for (const dev of [true, false]) {
    const c = camera(dev);
    const normal = c.render().card;
    c.toggle.current();
    c.render();
    const warm = c.render();
    warm.web.onLoadStart();
    assert.equal(warm.transition, "Switching to Admin Mode...");
    assert(!warm.badge);
    assert.equal(warm.card, normal);
    let reply;
    const send = c.page.window.ReactNativeWebView.postMessage;
    c.page.window.ReactNativeWebView.postMessage = data => { reply = data; };
    warm.web.onLoad({ nativeEvent: { url: warm.web.source.uri } });
    warm.web.onLoadEnd();
    const clean = c.render();
    assert(!clean.badge);
    assert.equal(clean.web.source.uri, adminUrl);
    c.page.window.ReactNativeWebView.postMessage = send;
    const deliver = url => clean.web.onMessage({ nativeEvent: { data: reply, url } });
    deliver("http://10.42.0.10");
    assert(!c.render().badge);
    deliver(new URL(adminUrl).origin);
    await flush();
    const active = c.render();
    assert(active.badge);
    assert.equal(active.transition, undefined);
    assert.equal(active.card[1].borderColor, "rgba(255, 183, 54, 0.8)");
    assert.equal(active.zoomControls.cameraFov, 100);
    active.badge.onPress();
    assert.equal(c.render().transition, "Switching to Normal Mode...");
    const normalWarm = c.render().web;
    normalWarm.onLoad({ nativeEvent: { url: normalUrl } });
    normalWarm.onLoadEnd();
    const done = c.render();
    assert.equal(done.card, normal);
    assert(!done.badge && !done.transition);
    assert.equal(c.logs.some(line => line.includes("[AdminMode]")), dev);
    assert(!c.logs.some(line => line.includes("http") || line.includes("@")));
    if (dev) {
      assert(c.logs.some(line => line.includes("Admin Mode active")));
      assert(c.logs.some(line => line.includes("Exiting Admin Mode")));
    }
    c.unmount();
  }
});

test("Origin alone cannot verify an old document, wrong path or denied admin page", () => {
  for (const failure of ["stale", "path", "status"]) {
    const c = camera(true);
    c.toggle.current();
    const web = finishWarmup(c, adminUrl);
    let reply;
    c.page.window.ReactNativeWebView.postMessage = data => { reply = data; };
    if (failure === "path") c.page.location.href = normalUrl;
    if (failure === "status") c.page.performance.getEntriesByType = () => [{ responseStatus: 401 }];
    web.onLoad({ nativeEvent: { url: adminUrl } });
    if (failure === "stale") web.onLoadStart();
    web.onMessage({ nativeEvent: { url: new URL(adminUrl).origin, data: reply } });
    assert(!c.render().badge);
    assert.equal(c.alerts.length, failure === "stale" ? 0 : 1);
    c.unmount();
  }
});

function finishWarmup(c, expected) {
  c.render(); // Let the layout effect replace only the camera WebView.
  const warm = c.render();
  assert(!warm.badge);
  warm.web.onLoadEnd();
  const web = c.render().web;
  assert.equal(web.source.uri, expected);
  return web;
}

test("Admin requires the protected player and survives manual, startup and Wi-Fi refresh", async () => {
  const c = camera();
  const before = c.render();
  assert.equal(before.web.source.uri, normalUrl);
  assert(!before.badge);
  c.toggle.current();
  before.inButton.onPress();
  for (const refresh of [
    () => {}, () => c.render().refresh(), () => c.timers.get(1000)(),
    () => {
      c.wifiStatus.status = "disconnected";
      c.render();
      c.wifiStatus.status = "matched";
      c.render();
    },
  ]) {
    refresh();
    const web = finishWarmup(c, adminUrl);
    assert(c.render().inButton.disabled);
    web.onLoad({ nativeEvent: { url: adminUrl } });
    await flush();
    assert(c.render().badge);
    assert.equal(c.render().zoomControls.cameraFov, 100);
  }
  c.render().badge.onPress();
  const web = finishWarmup(c, normalUrl);
  web.onLoad({ nativeEvent: { url: normalUrl } });
  assert(!c.render().badge && !c.render().inButton.disabled);
  assert.equal(c.alerts.length, 0);
  c.unmount();
  assert.equal(c.toggle.current, null);
});

test("Admin authorization failures, redirects and missing players never show ADMIN", () => {
  for (const failure of [401, 403, "redirect", "player"]) {
    const c = camera();
    c.toggle.current();
    const web = finishWarmup(c, adminUrl);
    if (typeof failure === "number") web.onHttpError({ nativeEvent: { statusCode: failure, url: adminUrl } });
    else {
      if (failure === "player") c.page.document.getElementById = () => null;
      web.onLoad({ nativeEvent: { url: failure === "redirect" ? normalUrl : adminUrl } });
    }
    assert(!c.render().cameraMode.admin);
    finishWarmup(c, normalUrl);
    web.onMessage({ nativeEvent: { url: adminUrl, data: JSON.stringify({ type: "admin-page", key: web.key, ok: true }) } });
    assert(!c.render().badge);
    assert.equal(c.alerts.length, 1);
    c.unmount();
  }
});

test("A pending camera request blocks both mode switches and badge exits", async () => {
  const c = camera();
  c.toggle.current();
  const web = finishWarmup(c, adminUrl);
  web.onLoad({ nativeEvent: { url: adminUrl } });
  await flush();
  const ready = c.render();
  ready.inButton.onPress();
  c.toggle.current();
  ready.badge.onPress();
  assert(c.render().badge.disabled);
  assert.equal(c.render().web.key, web.key);
  assert.equal(c.render().web.source.uri, adminUrl);
  c.unmount();
});

async function orientationCamera(flips = [false, false]) {
  const c = camera();
  c.config.Flips = flips;
  const { web } = c.render();
  web.onLoad({ nativeEvent: { url: web.source.uri } });
  await flush();
  return c;
}

for (const prefix of ["", "Source"]) {
  test((prefix || "Detector") + " blocks camera handlers through Alignment and verified Admin Mode", async () => {
    const m = hooks(), device = {}, writes = [];
    const Media = load(`src/components/${prefix}Tabs/${prefix}MediaControl/${prefix}MediaControl.jsx`, {
      react: m.react, "react-native": native, "@expo/vector-icons": icons,
      "../../Video/CameraZoomControl": "Zoom", "./SourceFunctionControl": "Functions",
      "../../../services/mediaControlService": {
        readMediaControlState: () => read.promise,
        writeMediaControlState: async (_, value) => { writes.push(value); return true; },
        readAxisRaw: async () => null,
      },
    }, { console: quiet });
    let read = deferred(), media;
    const c = camera(false, ({ zoomControls, isZoomPending }) => {
      media = m.render(() => Media.default({ device, zoomControls, isZoomPending }));
      return find(media, node => node.type === "Zoom").props;
    });
    c.config.Flips = [false, true];
    c.render().web.onLoad({ nativeEvent: { url: normalUrl } });
    await flush();
    const notice = view => find(view.controls, node =>
      node.children.includes("Camera controls are unavailable during alignment."));
    const attempt = view => {
      // Invoke callbacks directly even when the native disabled prop would stop them.
      view.inButton.onPress();
      view.outButton.onPress();
      view.axis(0).onValueChange(true);
      view.axis(1).onValueChange(false);
      view.save.onPress();
      assert.equal(c.render().zoomRequest, null);
      assert(!c.timers.has(15000));
      assert(!find(c.render().controls, node => node.type === "Spinner"));
    };
    const assertBlocked = () => {
      const view = c.render();
      assert(notice(view));
      for (const control of [view.inButton, view.outButton, view.axis(0), view.axis(1), view.save]) {
        assert.equal(control.disabled, true);
      }
      attempt(view);
      assert.deepEqual(c.render().zoomControls.orientation, [false, true]);
    };
    const transition = async (label, result) => {
      read = deferred();
      const before = c.render();
      const command = button(media, label).props.onPress();
      attempt(before);
      await flush();
      attempt(c.render());
      read.resolve(result);
      await command;
    };
    const exit = prefix ? "Back to Normal" : "Stop Alignment";
    attempt(c.render()); // Initial media state still pending.
    read.resolve(1);
    await flush();
    assertBlocked();
    c.toggle.current();
    const admin = finishWarmup(c, adminUrl);
    admin.onLoad({ nativeEvent: { url: adminUrl } });
    await flush();
    assert(c.render().badge);
    assertBlocked();
    await transition(exit, 1); // Write succeeded but device still reports Alignment.
    assertBlocked();
    await transition(exit, null);
    assertBlocked();
    c.wifiStatus.status = "unknown";
    await transition(exit, 0);
    assert(!notice(c.render()));
    assert(c.render().inButton.disabled && c.render().axis(0).disabled);
    c.wifiStatus.status = "matched";
    const normal = c.render();
    assert(!normal.inButton.disabled && !normal.outButton.disabled);
    assert(!normal.axis(0).disabled && !normal.axis(1).disabled && normal.save.disabled);
    normal.axis(0).onValueChange(true);
    assert(!c.render().save.disabled);
    await transition("Alignment", null);
    assert(c.render().inButton.disabled && c.render().save.disabled);
    attempt(c.render());
    await transition("Alignment", 1);
    assert(c.render().save.disabled);
    attempt(c.render());
    await transition(exit, 0);
    assert(!c.render().save.disabled);
    assert.equal(c.render().zoomRequest, null);
    assert.deepEqual(writes, [0, 0, 0, 1, 1, 0]);
    assert.equal(c.calls.length, 2);
    assert(c.calls.every(call => !call.method));
    c.render().save.onPress();
    c.render();
    await flush();
    assert.equal(c.calls.filter(call => call.method === "POST").length, 1);
    m.unmount();
    c.unmount();
  });
}

test("Unknown or malformed orientation never becomes an editable false default", async () => {
  for (const invalid of [null, [false], [0, 1], [true, false, true]]) {
    const c = await orientationCamera(invalid);
    assert.equal(c.render().axis(0), undefined);
    assert.equal(c.render().save, undefined);
    assert.equal(c.calls.length, 1);
    c.unmount();
  }
});

for (const target of [[false, false], [true, false], [false, true], [true, true]]) {
  test("Both switches save in one POST and uninterrupted playback completes " + target, async () => {
    const initial = target.map(value => !value);
    const c = await orientationCamera(initial);
    const before = c.render();
    assert(before.save.disabled);
    for (const index of [0, 1]) {
      assert.equal(before.axis(index).value, initial[index]);
      before.axis(index).onValueChange(target[index]);
    }
    const draft = c.render();
    assert(!draft.save.disabled);
    assert.equal(c.calls.length, 1);
    Object.assign(c.config, { FOV: 4, TimeOverlay: "Black", ColorMode: "RGB" });
    draft.save.onPress();
    draft.save.onPress();
    draft.outButton.onPress();
    const busy = c.render();
    assert(busy.axis(0).disabled && busy.axis(1).disabled && busy.save.disabled);
    assert(busy.inButton.disabled && busy.outButton.disabled);
    assert(find(busy.controls, node => node.children.includes("Applying camera orientation...")));
    await flush();
    assert.equal(c.calls.length, 3);
    const post = c.calls[2];
    assert.equal(post.url, "/config.cgi");
    assert.equal(post.method, "POST");
    assert.equal(post.headers["Content-Type"], "text/plain;charset=UTF-8");
    assert.deepEqual(JSON.parse(post.body), { Media: { Video: { ...c.config, Flips: target } } });
    c.frame(21);
    c.frame(22);
    c.post.resolve({ ok: true, json: async () => JSON.parse(post.body) });
    await flush();
    c.frame(23);
    assert(c.render().zoomControls.orientationBusy);
    c.frame(24);
    const done = c.render();
    assert.equal(done.web.key, before.web.key);
    assert(!done.inButton.disabled && done.save.disabled);
    assert.deepEqual(done.zoomControls.orientation, target);
    assert.equal(done.zoomControls.cameraFov, 4);
    assert(!c.sampling() && !c.timers.has(15000));
    c.unmount();
  });
}

test("Merge only dirty axes, honor Wi-Fi and restart advancing samples after a stall", async () => {
  const c = await orientationCamera();
  c.render().axis(1).onValueChange(true);
  c.render().axis(1).onValueChange(false);
  assert(c.render().save.disabled);
  c.render().axis(0).onValueChange(true);
  c.config.Flips = [false, true];
  c.wifiStatus.status = "unknown";
  assert(c.render().save.disabled);
  c.render().save.onPress();
  assert.equal(c.render().zoomRequest, null);
  c.wifiStatus.status = "matched";
  c.render().save.onPress();
  c.render();
  await flush();
  const body = JSON.parse(c.calls[2].body);
  assert.deepEqual(body.Media.Video, { ...c.config, Flips: [true, true] });
  c.post.resolve({ ok: true, json: async () => body });
  await flush();
  for (const n of [21, 21, 22]) {
    c.frame(n);
    assert(c.render().zoomControls.zoomBusy);
  }
  c.frame(23);
  assert.equal(c.render().zoomRequest, null);
  assert(c.render().axis(1).value);
  c.unmount();
});

test("Latest GET can make a draft redundant, and zoom holds the same lock", async () => {
  const c = await orientationCamera();
  c.render().axis(1).onValueChange(true);
  const draft = c.render();
  draft.outButton.onPress();
  draft.save.onPress();
  assert.equal(c.render().zoomRequest.fov, 100);
  await flush();
  assert(!c.render().save.disabled);
  c.config.Flips = [true, true];
  c.render().save.onPress();
  c.render();
  await flush();
  assert.equal(c.render().zoomRequest, null);
  assert(c.render().save.disabled && c.render().axis(0).value);
  assert.equal(c.calls.length, 3);
  assert(c.calls.every(call => !call.method));
  c.unmount();
});

test("Invalid fresh GET, failed POST and mismatched response never confirm a draft", async () => {
  for (const failure of ["GET", "POST", "mismatch"]) {
    const c = await orientationCamera();
    c.render().axis(0).onValueChange(true);
    if (failure === "GET") c.config.Flips = [0, false];
    c.render().save.onPress();
    c.render();
    c.post.resolve({ ok: failure !== "POST", status: 500, json: async () => ({ Media: { Video: c.config } }) });
    await flush();
    assert.equal(c.calls.length, failure === "GET" ? 2 : 3);
    const done = c.render();
    assert(done.zoomControls.orientationError);
    assert(!done.save.disabled && !c.sampling());
    c.unmount();
  }
});

test("Confirmation survives a video timeout, and cancellation rejects a late reply", async () => {
  for (const confirmed of [true, false]) {
    const c = await orientationCamera();
    c.render().axis(0).onValueChange(true);
    c.render().save.onPress();
    const busy = c.render();
    await flush();
    if (confirmed) {
      c.post.resolve({ ok: true, json: async () => JSON.parse(c.calls[2].body) });
      await flush();
      c.timers.get(15000)();
      assert.match(c.render().zoomControls.orientationError, /Orientation saved.*unverified/);
      assert(c.render().axis(0).value && c.render().save.disabled);
    } else {
      busy.cancelZoom();
      assert.match(c.render().zoomControls.orientationError, /closed/);
      busy.handleZoomResult({ type: "zoom-confirmed", id: busy.zoomRequest.id, flips: [true, false] });
      assert.equal(c.render().axis(0), undefined);
    }
    assert(c.calls[2].signal.aborted && !c.sampling() && !c.timers.has(15000));
    c.unmount();
  }
});

test("Zoom requires matched Wi-Fi, reads the live page and skips an already configured FOV", async () => {
  const c = camera();
  for (const status of ["unknown", "disconnected"]) {
    c.wifiStatus.status = status;
    const { web, inButton, outButton } = c.render();
    assert(inButton.disabled && outButton.disabled);
    web.onLoad({ nativeEvent: { url: web.source.uri } });
    inButton.onPress();
    assert.equal(c.render().zoomRequest, null);
    assert.equal(c.calls.length, 0);
  }
  c.wifiStatus.status = "matched";
  const stale = c.render().web;
  stale.onLoad({ nativeEvent: { url: stale.source.uri } });
  assert.equal(c.calls.length, 0);
  c.render().web.onLoadEnd();
  const { web } = c.render();
  web.onLoad({ nativeEvent: { url: web.source.uri } });
  await flush();
  assert.equal(c.render().zoomControls.cameraFov, 100);
  c.render().outButton.onPress();
  assert.equal(c.render().zoomRequest.fov, 100);
  await flush();
  assert.equal(c.render().zoomRequest, null);
  assert.deepEqual(c.calls.map(call => [call.url, call.method]), [
    ["/config.cgi", undefined], ["/config.cgi", undefined],
  ]);
  assert(!c.sampling());
  c.unmount();
});

test("One POST preserves video settings and waits for confirmation, a pause and two advancing samples", async () => {
  const c = camera();
  const { web, inButton, outButton } = c.render();
  inButton.onPress();
  outButton.onPress();
  const busy = c.render();
  assert.equal(busy.zoomRequest.fov, 4);
  assert.equal(busy.zoomRequest.deadline, 16000);
  assert(busy.inButton.disabled && busy.outButton.disabled);
  assert(find(busy.controls, node => node.type === "Spinner"));
  await flush();
  assert.equal(c.calls.length, 2);
  assert.equal(c.calls[1].url, "/config.cgi");
  assert.equal(c.calls[1].method, "POST");
  assert.deepEqual(JSON.parse(c.calls[1].body), { Media: { Video: { ...c.config, FOV: "4" } } });
  c.confirm("4");
  await flush();
  for (const frames of [21, 22, 22, 23]) {
    c.frame(frames);
    assert(c.render().zoomControls.zoomBusy);
  }
  c.frame(24);
  const done = c.render();
  assert.equal(done.zoomControls.cameraFov, 4);
  assert(!done.inButton.disabled && !done.outButton.disabled);
  assert.equal(done.web.key, web.key);
  assert(!c.sampling() && !c.timers.has(15000));
  c.unmount();
});

test("Recovery before confirmation cannot mask mismatched configuration", async () => {
  const c = camera();
  c.render().inButton.onPress();
  c.render();
  await flush();
  for (const count of [20, 21, 22]) c.frame(count);
  assert(c.render().zoomControls.zoomBusy);
  c.confirm("100");
  await flush();
  const failed = c.render();
  assert.match(failed.zoomControls.zoomError, /does not match/);
  assert.equal(failed.zoomControls.cameraFov, null);
  assert(!c.sampling() && !failed.inButton.disabled);
  c.unmount();
});

test("Timeout aborts the page request, ignores stale results and clears timers on close", async () => {
  const c = camera();
  c.render().inButton.onPress();
  const first = c.render();
  await flush();
  c.timers.get(15000)();
  const failed = c.render();
  assert.match(failed.zoomControls.zoomError, /Timed out/);
  assert(c.calls[1].signal.aborted && !c.sampling());
  failed.inButton.onPress();
  const next = c.render();
  assert.equal(next.zoomControls.zoomError, null);
  assert.notEqual(next.zoomRequest.id, first.zoomRequest.id);
  next.handleZoomResult({ type: "zoom-result", id: first.zoomRequest.id, recovered: true });
  assert(c.render().zoomControls.zoomBusy);
  await flush();
  c.unmount();
  assert(c.calls.at(-1).signal.aborted && !c.sampling());
  assert.equal(c.timers.size, 0);
});

// Exercise the real dashboards and media controls, with unrelated tabs stubbed.
for (const source of [false, true]) {
  const prefix = source ? "Source" : "";
  const tabs = prefix + "Tabs", media = prefix + "MediaControl";
  test(tabs + " keeps zoom across ordinary tabs and cancels when the camera closes", async () => {
    const h = hooks(), m = hooks(), writes = [], timers = new Set();
    const globals = {
      console: quiet,
      setTimeout: fn => { timers.add(fn); return fn; },
      clearTimeout: fn => timers.delete(fn),
    };
    const useZoom = load("src/hooks/useCameraZoom.js", { react: h.react }, globals).default;
    const useInfo = load("src/hooks/useDeviceInformation.js", { react: h.react }).default;
    let infoReads = 0;
    const readInfo = async () => ({ ssid: "device-" + ++infoReads });
    const Dashboard = load("src/components/" + tabs + "/" + tabs + ".jsx", {
      react: h.react, "react-native": native, "expo-linear-gradient": {},
      "../../hooks/useCameraZoom": useZoom,
      "../../hooks/useDeviceInformation": useInfo,
      "../../hooks/useWifiSsidDiagnostics": (_, ssid) => ({ status: "matched", ssid }),
      "../../services/deviceInfoService": { readDeviceInformation: readInfo },
      "../../services/sourceDeviceInfoService": { readSourceDeviceInformation: readInfo },
      "../Video/VideoStream": "Video", "../AlertBanner/AlertBanner": {},
      "../HorizontalTabBar/HorizontalTabBar": "Bar",
      "./GenericAccess/GenericAccess": "Generic", "../Tabs/GenericAccess/GenericAccess": "Generic",
      "./DeviceSettings/DeviceSettings": "Settings", "./SourceSettings/SourceSettings": "Settings",
      "./SourceDiagnostics/SourceDiagnostics": "Diagnostics",
      ["./" + media + "/" + media]: "Media",
      ...Object.fromEntries(["DeviceInfo", "Environmental", "AlertNotification"].map(name =>
        ["./" + prefix + name + "/" + prefix + name, name])),
    }, globals).default;
    const Media = load("src/components/" + tabs + "/" + media + "/" + media + ".jsx", {
      react: m.react, "react-native": native, "@expo/vector-icons": icons,
      "../../Video/CameraZoomControl": "Zoom", "./SourceFunctionControl": "Functions",
      "../../../services/mediaControlService": {
        readMediaControlState: async () => 0, readAxisRaw: async () => null,
        writeMediaControlState: async (_, mode) => { writes.push(mode); return true; },
      },
    }, globals).default;
    let device = { id: "one" };
    const cameraToggleRef = { current: null };
    const render = () => h.render(() => Dashboard({ device, cameraToggleRef }));
    const select = label => button(render(), label).props.onPress();
    const video = () => find(render(), node => node.type === "Video")?.props;
    const controls = () => m.render(() => Media(find(render(), node => node.type === "Media").props));
    const zoom = () => find(controls(), node => node.type === "Zoom").props;
    const controlTab = source ? "Source Control" : "Device Control";

    assert.equal(video().cameraMode.admin, false);
    await flush();
    assert.equal(video().wifiStatus.ssid, "device-1");
    const infoTab = source ? "Source Info" : "Device Info";
    select(infoTab);
    select(infoTab);
    assert.equal(video().wifiStatus.ssid, "device-1");
    await flush();
    assert.equal(video().wifiStatus.ssid, "device-2");
    cameraToggleRef.current();
    assert(video().cameraMode.admin);
    select("Settings");
    select(controlTab);
    assert(video().cameraMode.admin);
    device = { id: "replacement" };
    assert.equal(video().cameraMode.admin, false);
    render();
    select(controlTab);
    video().onZoomResult({ type: "camera-fov-read", success: true, video: { FOV: "100" } });
    assert.equal(zoom().cameraFov, 100);
    const before = controls();
    zoom().onZoomChange(4);
    if (!source) {
      await button(before, "Alignment").props.onPress();
      await button(before, "Zero Calibration").props.onPress();
      assert.deepEqual(writes, []);
    }
    const request = video().zoomRequest;
    assert.equal(request.fov, 4);
    await flush();
    const readsBeforeReturn = infoReads;
    select(infoTab);
    await flush();
    assert.equal(infoReads, readsBeforeReturn + 1);
    assert.equal(video().zoomRequest, request);
    select("Settings");
    assert.equal(video(), undefined);
    assert.equal(timers.size, 0);
    select(controlTab);
    assert.equal(video().zoomRequest, null);
    assert.match(zoom().zoomError, /Camera view closed/);
    video().onZoomResult({ type: "camera-fov-read", success: true, video: { FOV: "4", Flips: [false, true] } });
    zoom().onFlipChange(0, true);
    const beforeFlip = controls();
    zoom().onSaveOrientation();
    cameraToggleRef.current();
    assert.equal(video().cameraMode.admin, false);
    assert.deepEqual(video().zoomRequest.flipEdits, [true, null]);
    if (!source) {
      await button(beforeFlip, "Alignment").props.onPress();
      await button(beforeFlip, "Zero Calibration").props.onPress();
      assert.deepEqual(writes, []);
    }
    select(source ? "Diagnostics" : "Settings");
    assert.equal(timers.size, 0);
    select(controlTab);
    assert.match(zoom().orientationError, /Camera view closed/);
    zoom().onZoomChange(100);
    if (source) {
      select("Diagnostics");
      assert.equal(video(), undefined);
    } else {
      device = { id: "two" };
      render();
      assert.equal(video().zoomRequest, null);
      assert.equal(zoom().zoomError, null);
      const oldZoom = zoom();
      const align = button(controls(), "Alignment").props.onPress();
      oldZoom.onZoomChange(4);
      assert.equal(video().zoomRequest, null);
      await align;
      await button(controls(), "Zero Calibration").props.onPress();
      assert.deepEqual(writes, [1, 2]);
    }
    assert.equal(timers.size, 0);
    m.unmount();
    h.unmount();
  });
}
