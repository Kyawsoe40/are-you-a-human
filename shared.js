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
      bg: '#081a2e', floor: '#a8d4ef', floorAlt: '#8fc3e8', corridor: '#6fb3dd',
      hub: '#e6f5fe', room: '#f2fbff', wall: '#1d6fd1', accent: '#0ea5e9', text: '#0c4a6e', decor: '#ffffff', decor2: '#38bdf8', icon: '❄️',
      rooms: ['Crystal Garden','Ice Observatory','Frost Library','Glacier Gym','Snow Nursery','Prism Market','Aurora Tower','Frozen UFO Bay']
    },
    lunaris: {
      name: 'Planet Lunaris', theme: 'Moon / Night', shape: 'bubble',
      bg: '#04060f', floor: '#182740', floorAlt: '#22365a', corridor: '#3d5a85',
      hub: '#5b7bab', room: '#31496e', wall: '#e2e8f0', accent: '#fde68a', text: '#f1f5f9', decor: '#0b1526', decor2: '#fde68a', icon: '🌙',
      rooms: ['Moon Market','Crater Café','Lunar Library','Gravity Gym','Star Nursery','Meteor Lab','Eclipse Hall','Moon UFO Bay']
    },
    nebulon: {
      name: 'Planet Nebulon', theme: 'Nebula / Space', shape: 'oval',
      bg: '#12022b', floor: '#2c0a57', floorAlt: '#3d1280', corridor: '#6d28b8',
      hub: '#8b46e8', room: '#571f9e', wall: '#f5b8ff', accent: '#f472b6', text: '#fdf4ff', decor: '#ffffff', decor2: '#f472b6', icon: '✨',
      rooms: ['Nebula Library','Meteor Café','Star Observatory','Gravity Gym','Alien Nursery','Signal Tower','Crystal Ring','UFO Bay']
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

  // Deterministic room layout for a planet + floor (0,1,2).
  function roomsFor(planetKey, floor) {
    var planet = PLANETS[planetKey] || PLANETS.zorvia;
    var rooms = [];
    var rot = floor * (Math.PI / 8); // each floor rotated a little
    for (var i = 0; i < 8; i++) {
      var a = rot + (i / 8) * Math.PI * 2;
      var r = 205;
      if (planet.shape === 'bubble') r = [225, 175, 210, 160, 230, 185, 215, 170][i];
      if (planet.shape === 'oval') r = 200;
      rooms.push({
        idx: i,
        name: planet.rooms[(i + floor * 3) % 8],
        angle: a,
        cx: Math.cos(a) * ROOM_DIST,
        cy: Math.sin(a) * ROOM_DIST,
        r: r,
        // ellipse axes for nebulon (long axis pointing outward)
        rx: planet.shape === 'oval' ? 240 : r,
        ry: planet.shape === 'oval' ? 165 : r,
        doorAngle: a + Math.PI, // door faces the hub
        shape: planet.shape
      });
    }
    return rooms;
  }

  // Normalized elliptical distance of point (x,y) to a room boundary (1 = on wall).
  function roomNorm(room, x, y) {
    var dx = x - room.cx, dy = y - room.cy;
    if (room.shape === 'oval') {
      var c = Math.cos(-room.angle), s = Math.sin(-room.angle);
      var lx = dx * c - dy * s, ly = dx * s + dy * c;
      return Math.sqrt((lx * lx) / (room.rx * room.rx) + (ly * ly) / (room.ry * room.ry));
    }
    return Math.sqrt(dx * dx + dy * dy) / room.r;
  }

  function doorPoint(room) {
    // Point on the room wall facing the hub.
    if (room.shape === 'oval') {
      return { x: room.cx - Math.cos(room.angle) * room.rx, y: room.cy - Math.sin(room.angle) * room.ry };
    }
    return { x: room.cx + Math.cos(room.doorAngle) * room.r, y: room.cy + Math.sin(room.doorAngle) * room.r };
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
    // small step search for diagonal sliding along curved walls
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
    if (Math.sqrt(x * x + y * y) < HUB_R) return { name: 'Central Hall', idx: -1 };
    return { name: 'Ring Corridor', idx: -2 };
  }

  // Clue spots (6 per floor) and mission stations (3 per floor), inside rooms.
  function clueSpots(planetKey, floor) {
    var rooms = roomsFor(planetKey, floor);
    return [0, 1, 3, 4, 6, 7].map(function (ri, k) {
      var room = rooms[ri];
      return { id: 'c' + floor + '-' + k, floor: floor, x: room.cx + 60, y: room.cy - 50, room: room.name };
    });
  }
  function missionStations(planetKey, floor) {
    var rooms = roomsFor(planetKey, floor);
    return [1, 4, 6].map(function (ri, k) {
      var room = rooms[ri];
      return { id: 'm' + floor + '-' + k, floor: floor, x: room.cx - 55, y: room.cy + 55, room: room.name,
               mission: MISSIONS[(floor * 3 + k) % MISSIONS.length] };
    });
  }
  function stairs(floor) {
    // Stair pads in the hub. Floor 0: up only. Floor 2: down only. Floor 1: both.
    var pads = [];
    if (floor < 2) pads.push({ dir: 1, x: 120, y: -120, label: '▲ UP' });
    if (floor > 0) pads.push({ dir: -1, x: -120, y: 120, label: '▼ DOWN' });
    return pads;
  }
  var MEETING_BUTTON = { floor: 1, x: 0, y: 0 }; // emergency button, Floor 2 hub

  return {
    WORLD_R: WORLD_R, HUB_R: HUB_R, ROOM_DIST: ROOM_DIST, PLAYER_R: PLAYER_R,
    VISION_R: VISION_R, REVEAL_RANGE: REVEAL_RANGE, PLAYER_SPEED: PLAYER_SPEED,
    COLORS: COLORS, PLANETS: PLANETS, MISSIONS: MISSIONS, POWERS: POWERS,
    roomsFor: roomsFor, roomNorm: roomNorm, doorPoint: doorPoint, walkable: walkable,
    slideMove: slideMove, roomAt: roomAt, clueSpots: clueSpots,
    missionStations: missionStations, stairs: stairs, MEETING_BUTTON: MEETING_BUTTON,
    angDiff: angDiff, DOOR_HALF: DOOR_HALF
  };
});
