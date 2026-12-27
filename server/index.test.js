const assert = require("node:assert/strict");
const { describe, it, before, after } = require("node:test");
const http = require("node:http");

const app = require("./index");
const { clampMetric } = app;

function requestJson(baseUrl, method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      `${baseUrl}${path}`,
      {
        method,
        headers: payload
          ? {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data || "{}") });
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe("server/index.js", () => {
  let server;
  let baseUrl;

  before(
    () =>
      new Promise((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      })
  );

  after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
      })
  );

  it("clampMetric preserves valid 0 and clamps out-of-range values", () => {
    assert.equal(clampMetric(0, 35), 0);
    assert.equal(clampMetric("0", 60), 0);
    assert.equal(clampMetric(125, 35), 100);
    assert.equal(clampMetric(-5, 35), 0);
    assert.equal(clampMetric(undefined, 60), 60);
    assert.equal(clampMetric(null, 35), 35);
    assert.equal(clampMetric("not-a-number", 60), 60);
  });

  it("GET /api/health returns service status metadata", async () => {
    const res = await requestJson(baseUrl, "GET", "/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.json.status, "ok");
    assert.equal(res.json.service, "caresim-margaret-server");
    assert.equal(typeof res.json.apiKeyConfigured, "boolean");
  });

  it("POST /api/evaluate rejects empty transcript with 400", async () => {
    const res = await requestJson(baseUrl, "POST", "/api/evaluate", {
      transcript: [],
    });
    assert.equal(res.status, 400);
  });

  it("POST /api/fallback-turn rejects blank studentMessage with 400", async () => {
    const res = await requestJson(baseUrl, "POST", "/api/fallback-turn", {
      studentMessage: "   ",
      transcript: [],
    });
    assert.equal(res.status, 400);
  });
});
