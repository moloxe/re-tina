var e=`import ReTina from '../_lib'

const rt = new ReTina({
  globals: /* wgsl */ \`
    // Borwein's eta-series terms. d_n ~ 5.83^n must stay below f32 max (~3.4e38).
    const BORWEIN_N: i32 = 40;

    const LN2: f32 = 0.6931471805599453;
    const LN_PI: f32 = 1.1447298858494002;
    const HALF_LN_TWO_PI: f32 = 0.9189385332046727;

    fn cmul(a: vec2f, b: vec2f) -> vec2f {
      return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
    }

    fn cdiv(a: vec2f, b: vec2f) -> vec2f {
      return vec2f(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / dot(b, b);
    }

    fn cexp(z: vec2f) -> vec2f {
      return exp(z.x) * vec2f(cos(z.y), sin(z.y));
    }

    fn clog(z: vec2f) -> vec2f {
      return vec2f(log(max(length(z), 1e-30)), atan2(z.y, z.x));
    }

    // Dirichlet eta η(z) = Σ (-1)^k / (k+1)^z, accelerated with Borwein's algorithm.
    fn eta(z: vec2f) -> vec2f {
      let n = f32(BORWEIN_N);

      var term = 1.0;
      var dn = 1.0;
      for (var i = 1; i <= BORWEIN_N; i++) {
        let fi = f32(i);
        term *= 4.0 * (n + fi - 1.0) * (n - fi + 1.0) / ((2.0 * fi) * (2.0 * fi - 1.0));
        dn += term;
      }

      var sum = vec2f(0.0);
      var dk = 1.0;
      var sign = 1.0;
      term = 1.0;
      for (var k = 0; k < BORWEIN_N; k++) {
        if (k > 0) {
          let fk = f32(k);
          term *= 4.0 * (n + fk - 1.0) * (n - fk + 1.0) / ((2.0 * fk) * (2.0 * fk - 1.0));
          dk += term;
        }
        let L = log(f32(k + 1));
        let power = exp(-z.x * L) * vec2f(cos(z.y * L), -sin(z.y * L));
        sum += sign * (dk / dn - 1.0) * power;
        sign = -sign;
      }
      return -sum;
    }

    // ζ(z) = η(z) / (1 - 2^(1-z)), accurate for Re(z) >= 1/2.
    fn zetaRight(z: vec2f) -> vec2f {
      let pow2 = cexp(vec2f(1.0 - z.x, -z.y) * LN2);
      return cdiv(eta(z), vec2f(1.0 - pow2.x, -pow2.y));
    }

    // log Γ(z) for Re(z) > 0: shift to Re >= 10, then Stirling series.
    fn clnGamma(zIn: vec2f) -> vec2f {
      var z = zIn;
      var shift = vec2f(0.0);
      for (var i = 0; i < 64 && z.x < 10.0; i++) {
        shift += clog(z);
        z.x += 1.0;
      }
      let inv = cdiv(vec2f(1.0, 0.0), z);
      let inv2 = cmul(inv, inv);
      let series = cmul(inv, vec2f(1.0 / 12.0, 0.0)
        - cmul(inv2, vec2f(1.0 / 360.0, 0.0) - inv2 / 1260.0));
      return cmul(z - vec2f(0.5, 0.0), clog(z)) - z
        + vec2f(HALF_LN_TWO_PI, 0.0) + series - shift;
    }

    // log sin(z) without overflowing cosh/sinh for large |Im z|.
    fn clogsin(zIn: vec2f) -> vec2f {
      let flip = zIn.y < 0.0;
      let z = select(zIn, vec2f(zIn.x, -zIn.y), flip);
      // sin z = (i/2) e^(-iz) (1 - e^(2iz)), with |e^(2iz)| <= 1 when Im z >= 0
      let e2iz = cexp(vec2f(-2.0 * z.y, 2.0 * z.x));
      var r = vec2f(z.y, -z.x) + clog(vec2f(1.0 - e2iz.x, -e2iz.y)) + vec2f(-LN2, PI * 0.5);
      if (flip) {
        r.y = -r.y;
      }
      return r;
    }

    // log ζ(z). For Re(z) < 1/2 uses the functional equation
    // ζ(z) = 2^z π^(z-1) sin(πz/2) Γ(1-z) ζ(1-z), summed in log space.
    fn zetaLog(z: vec2f) -> vec2f {
      if (z.x >= 0.5) {
        return clog(zetaRight(z));
      }
      let w = vec2f(1.0 - z.x, -z.y);
      return z * LN2
        + vec2f(z.x - 1.0, z.y) * LN_PI
        + clogsin(z * (PI * 0.5))
        + clnGamma(w)
        + clog(zetaRight(w));
    }
  \`,
  main: /* wgsl */ \`
    var scale = vec2f(30f + 20f * sin(U.time * 0.5));
    var xy = uv * 2f - 1f;
    xy *= vec2f(U.width / U.height, -1f);

    // Slow pan along the imaginary axis to visit the first non-trivial zeros.
    let center = vec2f(-U.width * 0.01, 0f);
    let z = center + xy * scale;

    let lz = zetaLog(z);
    let logMod = clamp(lz.x, -60f, 60f);

    let hue = fract(lz.y / TWO_PI);

    // Logarithmic lightness: 0 at zeros, 0.5 where |ζ| = 1, approaches 1 slowly for large |ζ|
    // so the curved rainbow bands remain visible across the left half-plane.
    let k = select(0.6, 0.2, logMod > 0f);
    let lightness = 0.5 + atan(k * logMod) / PI;
    let sat = select(1f, 2f * (1f - lightness), lightness > 0.5);
    let bri = select(2f * lightness, 1f, lightness > 0.5);

    let c = hsv2rgb(vec3f(hue, sat, bri));

    return vec4f(c, 1f);
  \`,
})

rt.start()
`;export{e as default};