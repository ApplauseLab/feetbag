const port = Number(process.env.PORT ?? 4173);
const html = () => new Response(Bun.file(new URL("./index.html", import.meta.url)), {
  headers: { "content-type": "text/html; charset=utf-8" },
});

const server = Bun.serve({
  port,
  routes: {
    "/": html(),
    "/orders": html(),
    "/inventory": html(),
    "/activity": html(),
    "/dist/index.js": new Response(Bun.file(new URL("../dist/index.js", import.meta.url)), {
      headers: { "content-type": "text/javascript; charset=utf-8" },
    }),
    "/dist/runtime/index.js": new Response(Bun.file(new URL("../dist/runtime/index.js", import.meta.url)), {
      headers: { "content-type": "text/javascript; charset=utf-8" },
    }),
  },
  fetch() {
    return new Response("Not found", { status: 404 });
  },
});

console.log(`Feetbag live demo: ${server.url}`);
