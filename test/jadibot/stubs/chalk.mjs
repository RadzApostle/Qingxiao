const f = new Proxy(function () {}, { get: () => f, apply: (_t, _s, a) => String(a[0]) })
export default f
