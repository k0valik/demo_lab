// Display names for CS2 weapon ids found in demo events. Kept separate from the legacy highlight
// builder so raw-fact/analysis helpers do not depend on the retired single-player detector.

function isKnife(w) {
  return !!w && (w.startsWith('knife') || w === 'bayonet');
}

function weaponName(w) {
  if (!w) return '?';
  if (isKnife(w)) return 'Knife';
  const map = {
    taser: 'Zeus',
    hkp2000: 'P2000',
    usp_silencer: 'USP-S',
    m4a1_silencer: 'M4A1-S',
    m4a1: 'M4A4',
    cz75a: 'CZ75',
    deagle: 'Deagle',
    revolver: 'R8',
    mp5sd: 'MP5-SD',
    ssg08: 'Scout',
    awp: 'AWP',
    ak47: 'AK-47',
    galilar: 'Galil',
    famas: 'FAMAS',
    aug: 'AUG',
    sg556: 'SG 553',
    glock: 'Glock',
    p250: 'P250',
    fiveseven: 'Five-SeveN',
    tec9: 'Tec-9',
    elite: 'Dualies',
    mac10: 'MAC-10',
    mp9: 'MP9',
    mp7: 'MP7',
    ump45: 'UMP-45',
    p90: 'P90',
    bizon: 'PP-Bizon',
    nova: 'Nova',
    xm1014: 'XM1014',
    mag7: 'MAG-7',
    sawedoff: 'Sawed-Off',
    m249: 'M249',
    negev: 'Negev',
    g3sg1: 'G3SG1',
    scar20: 'SCAR-20',
    hegrenade: 'HE',
    inferno: 'Molotov',
    molotov: 'Molotov',
    incgrenade: 'Incendiary',
    world: 'World'
  };
  return map[w] || w.toUpperCase();
}

module.exports = { weaponName, isKnife };
