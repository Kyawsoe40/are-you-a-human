// Shared world geometry for "Are You a Human?" — used by server (require) and browser (window.Shared).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Shared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WORLD_R = 850;          // outer wall radius of each circular floor
  var HUB_R = 250;            // central hall radius
  var ROOM_DIST = 590;        // distance of room centers from floor center
  var PLAYER_R = 15;
  var VISION_R = 430;         // fog-of-war sight radius (world units)
  var REVEAL_RANGE = 78;
  var PLAYER_SPEED = 235;     // world units / second

  var COLORS = [
    { name: 'Red',    hex: '#ef4444' }, { name: 'Pink',   hex: '#f472b6' },
    { name: 'Orange', hex: '#fb923c' }, { name: 'Yellow', hex: '#facc15' },
    { name: 'Lime',   hex: '#a3e635' }, { name: 'Green',  hex: '#22c55e' },
    { name: 'Mint',   hex: '#2dd4bf' }, { name: 'Cyan',   hex: '#22d3ee' },
    { name: 'Blue',   hex: '#3b82f6' }, { name: 'Purple', hex: '#a855f7' },
    { name: 'Violet', hex: '#7c3aed' }, { name: 'Brown',  hex: '#b45309' },
    { name: 'White',  hex: '#f8fafc' }, { name: 'Grey',   hex: '#94a3b8' },
    { name: 'Black',  hex: '#334155' }
  ];

  var PLANETS = {
    zorvia: {
      name: 'Planet Zorvia', theme: 'Crystal / Ice', shape: 'wedge',
      bg: '#0a1626', plaza: '#12283f', floor: '#a8c9e2', floorAlt: '#93b9d9', corridor: '#a8c9e2',
      hub: '#eaf6fd', room: '#d9f2ec', wall: '#2b5a86', trim: '#22b8d8', accent: '#0ea5e9', text: '#173a63', decor: '#ffffff', decor2: '#38bdf8', icon: '❄️',
      roomColors: ['#cfe8f7', '#d9f2ec', '#e3e9fb', '#cfeef2', '#dceffb', '#e8f6f0', '#d2e6f8', '#e6f0fd'],
      label: 'rgba(23,58,99,0.62)', bigNum: 'rgba(43,90,134,0.14)', line: 'rgba(43,90,134,0.22)',
      roomsByFloor: [['Crystal Garden', 'Ice Observatory', 'Frost Library', 'Glacier Gym', 'Snow Nursery', 'Prism Market', 'Aurora Tower', 'Frozen UFO Bay'], ['Icicle Arcade', 'Blizzard Kitchen', 'Crystal Chapel', 'Frozen Engine Room', 'Aurora Balcony', 'Diamond Vault'], ['Glacier Lab', 'Snowflake Studio', 'Ice Cave', 'Prism Observatory', 'Frost Greenhouse', 'Aurora Lounge', 'Crystal Dock']]
    },
    lunaris: {
      name: 'Planet Lunaris', theme: 'Moon / Night', shape: 'bubble',
      bg: '#05070f', plaza: '#0d1428', floor: '#1a2440', floorAlt: '#222f52', corridor: '#171f38',
      hub: '#2e3a5f', room: '#263154', wall: '#0c1226', trim: '#c9d6ee', accent: '#fde68a', text: '#f1f5f9', decor: '#0b1526', decor2: '#fde68a', icon: '🌙',
      roomColors: ['#263154', '#1f2a4c', '#2b375c', '#232f52', '#28345a', '#212e50', '#2e3a60', '#253158'],
      label: 'rgba(226,232,255,0.45)', bigNum: 'rgba(255,255,255,0.09)', line: 'rgba(201,214,238,0.22)',
      roomsByFloor: [['Moon Market', 'Crater Café', 'Lunar Library', 'Gravity Gym', 'Star Nursery', 'Meteor Lab', 'Eclipse Hall', 'Moon UFO Bay'], ['Tide Arcade', 'Moonlight Kitchen', 'Eclipse Chapel', 'Lunar Engine Room', 'Star Balcony', 'Moonstone Vault'], ['Crater Lab', 'Moonbeam Studio', 'Dark Side Cave', 'Eclipse Observatory', 'Lunar Greenhouse', 'Starlight Lounge', 'Moon Dock']]
    },
    nebulon: {
      name: 'Planet Nebulon', theme: 'Nebula / Space', shape: 'oval',
      bg: '#0d0618', plaza: '#1a0f30', floor: '#341a5c', floorAlt: '#42236e', corridor: '#2c1a4d',
      hub: '#40256b', room: '#4d2769', wall: '#1e0f3d', trim: '#ff9ad5', accent: '#f472b6', text: '#fdf4ff', decor: '#ffffff', decor2: '#f472b6', icon: '✨',
      roomColors: ['#4d2769', '#5f2d72', '#402d78', '#6b3268', '#4a2d80', '#5a2964', '#3d347d', '#652f79'],
      label: 'rgba(255,214,245,0.48)', bigNum: 'rgba(255,255,255,0.09)', line: 'rgba(255,154,213,0.24)',
      roomsByFloor: [['Nebula Library', 'Meteor Café', 'Star Observatory', 'Gravity Gym', 'Alien Nursery', 'Signal Tower', 'Crystal Ring', 'UFO Bay'], ['Comet Arcade', 'Nebula Kitchen', 'Star Chapel', 'Warp Engine Room', 'Galaxy Balcony', 'Stardust Vault'], ['Nebula Lab', 'Supernova Studio', 'Void Cave', 'Galaxy Observatory', 'Alien Greenhouse', 'Starlight Lounge', 'Nebula Dock']]
    }
  };

  var MISSIONS = [
    { id: 'ufo',     name: 'Fix the UFO',        icon: '🛸' },
    { id: 'language',name: 'Alien language',     icon: '👽' },
    { id: 'antenna', name: 'Charge the antenna', icon: '📡' },
    { id: 'stars',   name: 'Catch the stars',    icon: '⭐' },
    { id: 'feed',    name: 'Feed the baby alien',icon: '🍼' },
    { id: 'signal',  name: 'Send signal to space',icon: '📶' }
  ];

  var POWERS = ['Reflect', 'Shield', 'Speed', 'Invisible'];

  function angDiff(a, b) {
    var d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  // ---- Per-floor layouts: each floor has its OWN structure + design ----
  // Floor 1: ring corridor, 8 outer rooms around one central hall.
  // Floor 2: cross/plus corridors, 6 larger rooms, meeting button at centre.
  // Floor 3: twin halls + spiral corridor, 7 varied rooms at uneven spots.
  // Stair pads come in matching-coordinate pairs (teleport keeps x,y), so a
  // pad's coordinates are walkable on BOTH floors it connects.
  var STAIR_A = { x: 140, y: -140 };   // Floor 1 <-> Floor 2
  var STAIR_B = { x: -300, y: -80 };   // Floor 2 <-> Floor 3

  function floorLayout(planetKey, floor) {
    var planet = PLANETS[planetKey] || PLANETS.zorvia;
    var accents = [planet.accent, planet.decor2, planet.accent];
    if (floor === 1) return {
      kind: 'cross', name: 'Cross Hall', corridorName: 'Cross Corridor', pattern: 'grid',
      accent: accents[1],
      hubs: [{ x: 0, y: 0, r: 210, name: 'Cross Hall' }]
    };
    if (floor === 2) return {
      kind: 'twin', name: 'Twin Halls', corridorName: 'Spiral Corridor', pattern: 'spiral',
      accent: accents[2],
      hubs: [{ x: -260, y: 0, r: 190, name: 'West Hall' }, { x: 300, y: 80, r: 175, name: 'East Hall' }]
    };
    return {
      kind: 'ring', name: 'Central Hall', corridorName: 'Ring Corridor', pattern: 'rings',
      accent: accents[0],
      hubs: [{ x: 0, y: 0, r: HUB_R, name: 'Central Hall' }]
    };
  }

  function mkRoom(planet, floor, idx, cx, cy, rx, ry, angle, doorAngle, shape) {
    return {
      idx: idx, name: planet.roomsByFloor[floor][idx],
      cx: cx, cy: cy, rx: rx, ry: ry, r: Math.max(rx, ry),
      angle: angle, doorAngle: doorAngle, shape: shape || planet.shape
    };
  }

  // Deterministic room layout for a planet + floor (0,1,2). Floors differ in
  // room count, positions, sizes, shapes and door directions.
  function roomsFor(planetKey, floor) {
    var planet = PLANETS[planetKey] || PLANETS.zorvia;
    var rooms = [], i, a;
    if (floor === 1) {
      // 6 large rooms between the arms of the cross corridor
      var sizes = [[250, 195], [225, 215], [255, 190], [230, 210], [250, 195], [220, 220]];
      for (i = 0; i < 6; i++) {
        a = Math.PI / 6 + i * Math.PI / 3; // 30,90,150,... doors face centre
        rooms.push(mkRoom(planet, 1, i, Math.cos(a) * 545, Math.sin(a) * 545,
          sizes[i][0], sizes[i][1], a, a + Math.PI, planet.shape === 'wedge' ? 'wedge' : 'ellipse'));
      }
      return rooms;
    }
    if (floor === 2) {
      // 7 uneven rooms around twin halls; doors face the nearer hall
      var west = { x: -260, y: 0 }, east = { x: 300, y: 80 };
      var defs = [
        [-520, -370, 205, 185, west], [-110, -555, 265, 175, west],
        [385, -460, 200, 190, east], [600, -40, 215, 200, east],
        [445, 385, 210, 195, east], [-30, 555, 270, 175, west],
        [-565, 295, 200, 190, west]
      ];
      var shapes = [planet.shape, 'ellipse', planet.shape, 'ellipse', planet.shape, 'ellipse', planet.shape];
      for (i = 0; i < defs.length; i++) {
        var d = defs[i], hall = d[4];
        var door = Math.atan2(hall.y - d[1], hall.x - d[0]);
        rooms.push(mkRoom(planet, 2, i, d[0], d[1], d[2], d[3], door + Math.PI, door, shapes[i]));
      }
      return rooms;
    }
    // Floor 1: 8 rooms on a ring (original layout)
    for (i = 0; i < 8; i++) {
      a = (i / 8) * Math.PI * 2;
      var r = 205;
      if (planet.shape === 'bubble') r = [225, 175, 210, 160, 230, 185, 215, 170][i];
      var rx = planet.shape === 'oval' ? 240 : (planet.shape === 'wedge' ? 215 : r);
      var ry = planet.shape === 'oval' ? 165 : r;
      rooms.push(mkRoom(planet, 0, i, Math.cos(a) * ROOM_DIST, Math.sin(a) * ROOM_DIST,
        rx, ry, a, a + Math.PI));
    }
    return rooms;
  }

  // Normalized elliptical distance of point (x,y) to a room boundary (1 = on wall).
  function roomNorm(room, x, y) {
    var dx = x - room.cx, dy = y - room.cy;
    var c = Math.cos(-room.angle), s = Math.sin(-room.angle);
    var lx = dx * c - dy * s, ly = dx * s + dy * c;
    return Math.sqrt((lx * lx) / (room.rx * room.rx) + (ly * ly) / (room.ry * room.ry));
  }

  function doorPoint(room) {
    // Point on the room wall in the door direction (ellipse boundary).
    var phi = room.doorAngle - room.angle;
    var c = Math.cos(phi), s = Math.sin(phi);
    var t = 1 / Math.sqrt((c * c) / (room.rx * room.rx) + (s * s) / (room.ry * room.ry));
    return { x: room.cx + Math.cos(room.doorAngle) * t, y: room.cy + Math.sin(room.doorAngle) * t };
  }

  var DOOR_HALF = 0.30; // half-angle of the door opening (radians, from room center)

  // Is (x,y) a legal player center position on this floor?
  function walkable(planetKey, floor, x, y) {
    var d = Math.sqrt(x * x + y * y);
    if (d > WORLD_R - PLAYER_R) return false;
    var rooms = roomsFor(planetKey, floor);
    for (var i = 0; i < rooms.length; i++) {
      var room = rooms[i];
      var n = roomNorm(room, x, y);
      var band = (PLAYER_R + 6) / room.r; // wall thickness in normalized units
      if (Math.abs(n - 1) < band) {
        var ang = Math.atan2(y - room.cy, x - room.cx);
        if (Math.abs(angDiff(ang, room.doorAngle)) > DOOR_HALF) return false;
      }
    }
    return true;
  }

  // Move with wall sliding: try full move, then x-only, then y-only.
  function slideMove(planetKey, floor, x, y, dx, dy) {
    if (walkable(planetKey, floor, x + dx, y + dy)) return { x: x + dx, y: y + dy };
    if (walkable(planetKey, floor, x + dx, y)) return { x: x + dx, y: y };
    if (walkable(planetKey, floor, x, y + dy)) return { x: x, y: y + dy };
    for (var t = 0.75; t > 0; t -= 0.25) {
      if (walkable(planetKey, floor, x + dx * t, y + dy * t)) return { x: x + dx * t, y: y + dy * t };
    }
    return { x: x, y: y };
  }

  function roomAt(planetKey, floor, x, y) {
    var rooms = roomsFor(planetKey, floor);
    for (var i = 0; i < rooms.length; i++) {
      if (roomNorm(rooms[i], x, y) < 1) return rooms[i];
    }
    var layout = floorLayout(planetKey, floor);
    for (var j = 0; j < layout.hubs.length; j++) {
      var h = layout.hubs[j];
      if (Math.hypot(x - h.x, y - h.y) < h.r) return { name: h.name, idx: -1 };
    }
    return { name: layout.corridorName, idx: -2 };
  }

  // Clue spots (6 per floor) and mission stations (3 per floor), inside rooms,
  // offset sideways from the door line so they never block the doorway.
  function insideSpot(room, side, dist) {
    var perp = room.doorAngle + Math.PI / 2;
    return { x: room.cx + Math.cos(perp) * dist * side, y: room.cy + Math.sin(perp) * dist * side };
  }
  function clueSpots(planetKey, floor) {
    var rooms = roomsFor(planetKey, floor);
    return [0, 1, 2, 3, 4, 5].map(function (ri, k) {
      var room = rooms[ri % rooms.length], pos = insideSpot(room, 1, 72);
      return { id: 'c' + floor + '-' + k, floor: floor, x: pos.x, y: pos.y, room: room.name };
    });
  }
  function missionStations(planetKey, floor) {
    var rooms = roomsFor(planetKey, floor);
    var idxs = floor === 0 ? [1, 4, 6] : floor === 1 ? [0, 2, 4] : [1, 3, 5];
    return idxs.map(function (ri, k) {
      var room = rooms[ri], pos = insideSpot(room, -1, 72);
      return { id: 'm' + floor + '-' + k, floor: floor, x: pos.x, y: pos.y, room: room.name,
               mission: MISSIONS[(floor * 3 + k) % MISSIONS.length] };
    });
  }
  function stairs(floor) {
    if (floor === 0) return [{ dir: 1, x: STAIR_A.x, y: STAIR_A.y, label: '▲ UP' }];
    if (floor === 2) return [{ dir: -1, x: STAIR_B.x, y: STAIR_B.y, label: '▼ DOWN' }];
    return [
      { dir: -1, x: STAIR_A.x, y: STAIR_A.y, label: '▼ DOWN' },
      { dir: 1, x: STAIR_B.x, y: STAIR_B.y, label: '▲ UP' }
    ];
  }
  var MEETING_BUTTON = { floor: 1, x: 0, y: 0 }; // emergency button, Floor 2 cross centre

  // Hiding places: 4 wardrobes/lockers/pods per floor, deep inside rooms
  // (toward the outer wall, clear of clue/mission spots and doorways).
  // Themed per planet. `angle` = direction the doors face (toward room door).
  var HIDE_RANGE = 90;
  var HIDE_LABELS = { zorvia: 'Ice Wardrobe', lunaris: 'Moon Locker', nebulon: 'Nebula Pod' };
  function hideSpots(planetKey, floor) {
    var rooms = roomsFor(planetKey, floor);
    var idxs = floor === 0 ? [0, 2, 4, 6] : floor === 1 ? [0, 1, 3, 4] : [0, 2, 4, 6];
    return idxs.map(function (ri, k) {
      var room = rooms[ri];
      var out = room.doorAngle + Math.PI, perp = room.doorAngle + Math.PI / 2;
      return {
        id: 'h' + floor + '-' + k, floor: floor, room: room.name,
        label: HIDE_LABELS[planetKey] || 'Wardrobe',
        x: room.cx + Math.cos(out) * 100 + Math.cos(perp) * 40,
        y: room.cy + Math.sin(out) * 100 + Math.sin(perp) * 40,
        angle: room.doorAngle
      };
    });
  }

  return {
    WORLD_R: WORLD_R, HUB_R: HUB_R, ROOM_DIST: ROOM_DIST, PLAYER_R: PLAYER_R,
    VISION_R: VISION_R, REVEAL_RANGE: REVEAL_RANGE, PLAYER_SPEED: PLAYER_SPEED,
    COLORS: COLORS, PLANETS: PLANETS, MISSIONS: MISSIONS, POWERS: POWERS,
    roomsFor: roomsFor, roomNorm: roomNorm, doorPoint: doorPoint, walkable: walkable,
    slideMove: slideMove, roomAt: roomAt, clueSpots: clueSpots,
    missionStations: missionStations, stairs: stairs, MEETING_BUTTON: MEETING_BUTTON,
    hideSpots: hideSpots, HIDE_RANGE: HIDE_RANGE,
    floorLayout: floorLayout,
    angDiff: angDiff, DOOR_HALF: DOOR_HALF
  };
});
