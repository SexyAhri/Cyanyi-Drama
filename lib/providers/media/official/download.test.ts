import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { LookupFunction } from "node:net";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertOfficialVideoUrl, downloadOfficialVideo } from "./download";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns", () => ({ lookup: mocks.lookup }));
vi.mock("node:https", () => ({ get: mocks.get }));

beforeEach(() => { vi.resetAllMocks(); });

describe("official video destinations", () => {
  it.each([
    "http://cdn.example.com/x", "https://user:password@cdn.example.com/x",
    "https://localhost./x", "https://svc.cluster.local/x", "https://metadata.google.internal/x",
    "https://127.1/x", "https://0x7f000001/x", "https://10.0.1.5/x", "https://100.64.0.10/x",
    "https://192.168.1.1/x", "https://172.20.1.1/x", "https://169.254.169.254/x",
    "https://168.63.129.16/x", "https://[::1]/x", "https://[::ffff:127.0.0.1]/x",
    "https://[fc00::1]/x", "https://[2002:7f00:1::1]/x", "https://[fe80::1]/x",
    "file:///x", "data:text/plain;base64,YWJj", "data:video/mp4;base64,abc%", "data:video/mp4;base64,A=",
  ])("rejects %s before issuing any request", async url => {
    await expect(downloadOfficialVideo(url)).rejects.toThrow("MEDIA_DOWNLOAD_FAILED:403");
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("accepts public addresses and local MP4 bytes", async () => {
    expect(() => assertOfficialVideoUrl("https://8.8.8.8/clip.mp4")).not.toThrow();
    expect(() => assertOfficialVideoUrl("https://[2606:4700:4700::1111]/clip.mp4")).not.toThrow();
    await expect(downloadOfficialVideo("data:video/mp4;base64,YWJj")).resolves.toEqual(Buffer.from("abc"));
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("checks all DNS answers in the socket lookup and rejects mixed public/private responses", async () => {
    mocks.get.mockImplementation((_url, options: { lookup: LookupFunction }) => {
      const request = new EventEmitter();
      queueMicrotask(() => options.lookup("cdn.example.com", { all: true }, error => request.emit("error", error)));
      return request;
    });
    mocks.lookup.mockImplementation((_host, _options, callback) => {
      callback(null, [{ address: "8.8.8.8", family: 4 }, { address: "10.1.0.1", family: 4 }]);
    });
    await expect(downloadOfficialVideo("https://cdn.example.com/clip")).rejects.toThrow("MEDIA_DOWNLOAD_FAILED");
    expect(mocks.lookup).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it("never follows Location and passes no auth to the media host", async () => {
    const destroy = vi.fn();
    mocks.get.mockImplementation((_url, _options, respond) => {
      respond({ statusCode: 302, headers: { location: "https://localhost/" }, destroy });
      return new EventEmitter();
    });
    await expect(downloadOfficialVideo("https://cdn.example.com/clip?sig=x")).rejects.toThrow("MEDIA_DOWNLOAD_FAILED:302");
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get.mock.calls[0][1]).not.toHaveProperty("headers");
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("returns only the approved addresses to the socket and preserves signed queries", async () => {
    const signed = "https://cdn.example.com/clip.mp4?X-Amz-Signature=example";
    const addresses = [{ address: "8.8.8.8", family: 4 }];
    const received = vi.fn();
    mocks.lookup.mockImplementation((_host, _options, callback) => callback(null, addresses));
    mocks.get.mockImplementation((_url, options: { lookup: LookupFunction }, respond) => {
      options.lookup("cdn.example.com", { all: true }, received);
      respond(Object.assign(Readable.from([Buffer.from("abc")]), { statusCode: 200 }));
      return new EventEmitter();
    });
    await expect(downloadOfficialVideo(signed)).resolves.toEqual(Buffer.from("abc"));
    expect(mocks.get.mock.calls[0][0]).toBe(signed);
    expect(received).toHaveBeenCalledWith(null, addresses);
  });
});
