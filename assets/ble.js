/* R79's published chooser filters and optional service UUIDs. These are discovery
   hints, never a hardware identity or firmware compatibility verdict. */
(function () {
  'use strict';
  const prefixes = ['XiaoteBox', 'xiaotebox', 'XTBox', 'XTBO'];
  const services = {
    '3fc5b87c-bcc1-11ee-a506-0242ac120002': 'DATA',
    '3fc5c678-bcc1-11ee-a506-0242ac120002': 'OTA',
    '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'NUS',
    '02f00000-0000-0000-0000-00000000fe00': 'VENDOR3'
  };
  const flags = ['broadcast', 'read', 'writeWithoutResponse', 'write', 'notify',
    'indicate', 'authenticatedSignedWrites', 'reliableWrite', 'writableAuxiliaries'];
  const byId = function (id) { return document.getElementById(id); };
  const choose = byId('choose'), stop = byId('disconnect'), clear = byId('clear');
  const state = byId('state'), tree = byId('gatt'), log = byId('log');
  let current = null;
  // Keep a new connection from reusing the same native device during cancellation.
  let settling = null;

  function supportsBLE() {
    return !!navigator.bluetooth && typeof navigator.bluetooth.requestDevice === 'function';
  }
  function buttons() {
    choose.disabled = window.isSecureContext !== true || !supportsBLE() || !!current || !!settling;
    stop.disabled = !current || !current.device;
  }
  function line(text) {
    const row = document.createElement('div');
    row.textContent = text;
    log.appendChild(row);
    while (log.childNodes.length > 60) log.removeChild(log.firstChild);
  }
  function show(text) {
    state.textContent = text;
    line(text);
    buttons();
  }
  function dropLink(device) {
    // disconnect() may also cancel an in-progress connect.
    try { if (device && device.gatt) device.gatt.disconnect(); } catch (_) {}
  }
  function end(session, text, disconnect) {
    if (current !== session) return;
    current = null;
    if (session.device && session.onDrop) {
      session.device.removeEventListener('gattserverdisconnected', session.onDrop);
    }
    if (session.connecting) settling = session;
    if (disconnect) dropLink(session.device);
    tree.textContent = '未连接，无服务列表。';
    show(text);
  }
  function errorReason(err) {
    switch (err && err.name) {
      case 'NotFoundError': return '未选择设备或没有找到匹配设备。';
      case 'SecurityError':
      case 'NotAllowedError': return '蓝牙访问未获允许，请检查系统及浏览器权限。';
      case 'NetworkError': return '蓝牙连接不可用或已断开。';
      case 'NotSupportedError': return '浏览器或设备不支持这项操作。';
      default: return '蓝牙操作未完成。';
    }
  }
  function uuid(obj) {
    const value = typeof obj.uuid === 'string' ? obj.uuid.toLowerCase() : '';
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) ? value : '';
  }
  async function enumerate(session, server) {
    show('已连接，正在查找已授权的 GATT 服务。');
    const all = await server.getPrimaryServices();
    if (current !== session) return;
    tree.textContent = '';
    let count = 0, errors = 0;
    for (const service of all) {
      const key = uuid(service);
      if (!Object.prototype.hasOwnProperty.call(services, key)) continue;
      count++;
      const section = document.createElement('section');
      const title = document.createElement('strong');
      title.textContent = services[key] + ' · ' + key;
      section.appendChild(title);
      tree.appendChild(section);
      const list = document.createElement('ul');
      section.appendChild(list);
      try {
        const characteristics = await service.getCharacteristics();
        if (current !== session) return;
        for (const item of characteristics) {
          const row = document.createElement('li');
          const modes = flags.filter(function (flag) { return item.properties && item.properties[flag]; });
          row.textContent = (uuid(item) || '特征 UUID 未知') + ' · ' +
            (modes.join(', ') || '属性未知');
          list.appendChild(row);
        }
        if (!characteristics.length) list.textContent = '未发现可见特征。';
      } catch (_) {
        if (current !== session) return;
        errors++;
        list.textContent = '此服务的特征不可枚举。';
      }
    }
    if (!count) tree.textContent = '未发现已授权的 R79 服务。设备型号及固件版本未知。';
    show('已连接，可见 R79 服务 ' + count + ' 个。' + (errors ? '部分服务的特征不可枚举。' : ''));
  }
  async function proceed(session, selection) {
    try {
      const device = await selection;
      if (current !== session) return;
      session.device = device;
      if (!device.gatt) { end(session, '所选设备没有可用的 GATT 接口。', false); return; }
      session.onDrop = function () { end(session, '蓝牙连接已断开。', false); };
      device.addEventListener('gattserverdisconnected', session.onDrop);
      show('正在连接所选设备。');
      let server;
      session.connecting = true;
      try {
        server = await device.gatt.connect();
        if (current !== session) { dropLink(device); return; }
      } finally {
        session.connecting = false;
        if (settling === session) { settling = null; buttons(); }
      }
      try {
        await enumerate(session, server);
      } catch (_) {
        if (current !== session) return;
        if (!device.gatt.connected) { end(session, '蓝牙连接已断开。', true); return; }
        tree.textContent = '浏览器未能枚举 GATT 服务。';
        show('已连接，服务列表未知。');
      }
    } catch (err) {
      if (current === session) end(session, errorReason(err), true);
    }
  }
  choose.addEventListener('click', function (event) {
    if (event.isTrusted !== true || choose.disabled || current || settling ||
        window.isSecureContext !== true || !supportsBLE()) return;
    const session = {device: null, onDrop: null, connecting: false};
    current = session;
    tree.textContent = '等待设备选择。';
    show('请在蓝牙选择器中选择设备。');
    try {
      // Call synchronously during the click. Never expand to all nearby devices.
      const selection = navigator.bluetooth.requestDevice({
        filters: prefixes.map(function (prefix) { return {namePrefix: prefix}; }),
        optionalServices: Object.keys(services)
      });
      proceed(session, selection);
    } catch (err) {
      end(session, errorReason(err), true);
    }
  });
  stop.addEventListener('click', function () {
    if (current) end(current, '已请求断开，停止发现服务。', true);
  });
  clear.addEventListener('click', function () { log.textContent = ''; });
  window.addEventListener('pagehide', function () {
    if (current) end(current, '已离开页面，连接已关闭。', true);
  });
  function environment() {
    byId('secure').textContent = window.isSecureContext === true ? '是' : '否';
    byId('api').textContent = supportsBLE() ? '可用' : '未检测到';
    buttons();
  }
  window.addEventListener('pageshow', environment);
  environment();
  tree.textContent = '未连接，无服务列表。';
  state.textContent = '未连接。';
}());
