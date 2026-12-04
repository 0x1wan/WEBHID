// Loaded only into a temporary copy of the extension by the smoke test.
(() => {
  class TestDevice extends EventTarget {
    vendorId = 1003;
    productId = 65281;
    productName = "HIDVIEW fixture";
    collections = [{ usagePage: 65364, usage: 1, children: [], inputReports: [{ reportId: 2 }],
      outputReports: [{ reportId: 2 }], featureReports: [{ reportId: 3 }] },
      { usagePage: 65376, usage: 97, children: [], inputReports: [{ reportId: 0, items:[{reportSize:8,reportCount:32}] }],
        outputReports: [{ reportId: 0, items:[{reportSize:8,reportCount:32}] }], featureReports: [] },
      {usagePage:1,usage:6,children:[],featureReports:[],
        inputReports:[{reportId:0,items:[{reportSize:8,reportCount:8}]}],
        outputReports:[{reportId:0,items:[{reportSize:8,reportCount:8}]}]}];
    opened = false;
    async open() { this.opened = true; }
    async close() { this.opened = false; }
    async sendReport(id, data) {
      if (!this.opened) throw new DOMException("Device closed", "InvalidStateError");
      this.dispatchEvent(Object.assign(new Event("inputreport"), {
        reportId: id, data: new DataView(data.buffer, data.byteOffset, data.byteLength)
      }));
    }
    async sendFeatureReport() {}
    async receiveFeatureReport() { return new DataView(new ArrayBuffer(4)); }
  }
  const device = new TestDevice();
  class TestManager extends EventTarget {
    async requestDevice() { return [device]; }
    async getDevices() { return [device]; }
  }
  Object.defineProperty(globalThis, "HIDDevice", { value: TestDevice });
  Object.defineProperty(navigator, "hid", { value: new TestManager() });
})();
