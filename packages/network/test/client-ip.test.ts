import { afterEach, describe, expect, it } from "vite-plus/test";
import type { ClientIpSource, RunningService } from "../src/index.ts";
import {
  clientIp,
  createServiceApp,
  loadVerifierConfig,
  readClientIpSource,
  serveApp,
} from "../src/index.ts";
import { TEST_NODES, verifierEnv } from "./committee-keys.ts";

const running: Array<RunningService> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()));
});

const echoClientIp = async (source: ClientIpSource): Promise<number> => {
  const app = createServiceApp().get("/ip", (c) => c.text(clientIp(source, c) ?? "none"));
  const served = await serveApp(app, { hostname: "127.0.0.1", port: 0 });
  if (served.isErr()) {
    return expect.fail(served.error.message);
  }
  running.push(served.value);
  return served.value.port;
};

const ipOf = async (
  port: number,
  headers: Readonly<Record<string, string>> = {},
): Promise<string> => {
  const response = await fetch(`http://127.0.0.1:${port}/ip`, { headers });
  return response.text();
};

describe("readClientIpSource", () => {
  it("uses the socket address when CLIENT_IP_HEADER is not set", () => {
    const unset = readClientIpSource({});
    expect(unset.isOk() && unset.value).toStrictEqual({ status: "socket" });
    const empty = readClientIpSource({ CLIENT_IP_HEADER: "" });
    expect(empty.isOk() && empty.value).toStrictEqual({ status: "socket" });
  });

  it("reads the header name in lower case", () => {
    const source = readClientIpSource({ CLIENT_IP_HEADER: "CF-Connecting-IP" });
    expect(source.isOk() && source.value).toStrictEqual({
      status: "header",
      header: "cf-connecting-ip",
    });
  });

  it.each(["x forwarded", "x-ip:", "ip\n", "ä"])("refuses the header name %j", (header) => {
    const source = readClientIpSource({ CLIENT_IP_HEADER: header });
    expect(source.isErr() && source.error._tag).toBe("EnvVarInvalidError");
    expect(source.isErr() && source.error.message).toBe(
      "The environment variable CLIENT_IP_HEADER must be an HTTP header name.",
    );
  });
});

describe("clientIp", () => {
  it("gives the socket address without a header setting, and ignores client headers", async () => {
    const port = await echoClientIp({ status: "socket" });

    expect(await ipOf(port, { "x-forwarded-for": "203.0.113.9" })).toBe("127.0.0.1");
  });

  it("gives the address in the header that the operator names", async () => {
    const port = await echoClientIp({ status: "header", header: "cf-connecting-ip" });

    expect(await ipOf(port, { "CF-Connecting-IP": "198.51.100.7" })).toBe("198.51.100.7");
  });

  it("takes the last address of a list, which the nearest proxy added", async () => {
    const port = await echoClientIp({ status: "header", header: "x-forwarded-for" });

    expect(await ipOf(port, { "x-forwarded-for": "10.0.0.1, 203.0.113.5 ,198.51.100.8" })).toBe(
      "198.51.100.8",
    );
  });

  it("falls back to the socket address when the request has no such header", async () => {
    const port = await echoClientIp({ status: "header", header: "cf-connecting-ip" });

    expect(await ipOf(port)).toBe("127.0.0.1");
    expect(await ipOf(port, { "cf-connecting-ip": " , " })).toBe("127.0.0.1");
  });

  it("gives undefined when there is no socket, as in app.request", async () => {
    const app = createServiceApp().get("/ip", (c) =>
      c.text(clientIp({ status: "socket" }, c) ?? "none"),
    );

    expect(await (await app.request("/ip")).text()).toBe("none");
  });
});

describe("the verifier config", () => {
  it("reads the client IP source", () => {
    const [node] = TEST_NODES;
    const config = loadVerifierConfig(verifierEnv(node, { CLIENT_IP_HEADER: "X-Real-IP" }));
    expect(config.isOk() && config.value.clientIp).toStrictEqual({
      status: "header",
      header: "x-real-ip",
    });
    const fallback = loadVerifierConfig(verifierEnv(node));
    expect(fallback.isOk() && fallback.value.clientIp).toStrictEqual({ status: "socket" });
  });
});
