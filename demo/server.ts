const port = Number(process.env.PORT ?? 4173);
const html = () => new Response(Bun.file(new URL("./index.html", import.meta.url)), {
  headers: { "content-type": "text/html; charset=utf-8" },
});

const brand = (file: string, type: string) => new Response(Bun.file(new URL(`../assets/brand/green-gradient/${file}`, import.meta.url)), {
  headers: { "content-type": type },
});

const server = Bun.serve({
  port,
  routes: {
    "/shop.css": () => new Response(Bun.file(new URL("./shop.css", import.meta.url))),
    "/shop.js": () => new Response(Bun.file(new URL("./shop.js", import.meta.url))),
    "/shop-images/:name": (request) => new Response(Bun.file(new URL(`./images/${request.params.name}`, import.meta.url))),
    "/": html(),
    "/orders": html(),
    "/inventory": html(),
    "/activity": html(),
    "/favicon.ico": brand("favicon.ico", "image/x-icon"),
    "/feetbag-icon.svg": brand("feetbag-icon.svg", "image/svg+xml"),
    "/apple-touch-icon.png": brand("apple-touch-icon.png", "image/png"),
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
