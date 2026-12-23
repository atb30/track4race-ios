// Carteles de la indicación al estilo Google Maps: matrículas de carretera
// (E-5, A-4, N-301, CL-517…) con su color y el texto del destino o la calle.

// Matrícula de carretera española o europea: letras, guion opcional y número.
const REF = /^(E|AP|A|R|N|M|C|[A-Z]{1,3})-?\s?\d{1,4}[A-Z]?$/i;

/** Color del cartel según el tipo de vía (señalización española). */
export function shieldStyle(ref) {
  const r = String(ref).toUpperCase().replace(/\s+/g, '');
  if (/^E-?\d/.test(r)) return { bg: '#3E8E3A', fg: '#FFFFFF' }; // europea: verde
  if (/^(AP|A|R)-?\d/.test(r)) return { bg: '#1D5FB4', fg: '#FFFFFF' }; // autopista/autovía: azul
  if (/^N-?\d/.test(r)) return { bg: '#D0393B', fg: '#FFFFFF' }; // nacional: roja
  if (/^(CL|CM|CV|EX|CA|C|AG|AS|AR|A-?\d)/.test(r) && r.length <= 7) return { bg: '#E57A16', fg: '#FFFFFF' }; // autonómica: naranja
  return { bg: '#F2C230', fg: '#1F1F1F' }; // provincial/local: amarilla
}

const normalizeRef = (ref) => String(ref).trim().toUpperCase().replace(/^([A-Z]+)\s?(\d)/, '$1-$2');

const textsOf = (list) => (Array.isArray(list) ? list : [])
  .map((e) => (typeof e === 'string' ? e : e?.text))
  .filter((t) => typeof t === 'string' && t.trim())
  .map((t) => t.trim());

/**
 * Lo que va en el cartel de una maniobra.
 * @param maneuver { streetNames, sign } (sign: el «sign» de Valhalla)
 * @returns { shields: string[], exit: string|null, title: string|null }
 */
export function maneuverSignage(maneuver) {
  const sign = maneuver?.sign || {};
  const exit = textsOf(sign.exit_number_elements)[0] || null;
  const branch = textsOf(sign.exit_branch_elements);
  const toward = textsOf(sign.exit_toward_elements);
  const names = [...textsOf(sign.exit_name_elements), ...(maneuver?.streetNames || [])];

  const shields = [];
  const words = [];
  for (const raw of [...branch, ...names]) {
    // «A-4 / E-5» o «A-4;E-5» en un mismo nombre.
    for (const part of String(raw).split(/\s*[;/]\s*/)) {
      if (!part) continue;
      if (REF.test(part)) {
        const ref = normalizeRef(part);
        if (!shields.includes(ref)) shields.push(ref);
      } else if (!words.includes(part)) words.push(part);
    }
  }
  const towardWords = toward.filter((t) => !REF.test(t));
  for (const t of toward.filter((t) => REF.test(t))) {
    const ref = normalizeRef(t);
    if (!shields.includes(ref)) shields.push(ref);
  }
  const title = towardWords.length ? towardWords.slice(0, 2).join(' / ') : (words[0] || null);
  return { shields: shields.slice(0, 3), exit, title };
}
