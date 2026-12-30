# Gridlight

A browser game: swing, run, climb, swim and ride through New York City. An original game with its own heroes, gear and moves.

**[Play it in the browser](https://ayushmk7.github.io/Gridlight/)**

## Run

No build, no npm. Any static web server will do:

    python3 -m http.server 8080 --bind 127.0.0.1

Then open `http://localhost:8080/`: all five boroughs, built from the city's open data.

three.js 0.180.0 comes from jsdelivr. Needs WebGL 2 and a current browser.

## Keys

Keys can be changed in the pause menu (Esc).

| | |
|---|---|
| W A S D | Move |
| Space | Jump, twice for height; swim up |
| Shift | Sprint, climb faster |
| Z | Precise steps |
| F | Grip: climb walls |
| E | Swing mode on or off; also doors, seats and trains |
| Left mouse button or R | Fire a line, let go to drop it |
| Q / C | Reel in / reel out |
| X | Dive, let go, tuck; swim down |
| V | Centre the view |
| M / N | City map / corner map |
| P | Photo mode |
| G / B / T | Hail a cab / request a stop / skip the ride (hold) |

A gamepad and touch controls work too. In a station trains run by their timetable; the station panel calls one to a destination.

## Structure

| | |
|---|---|
| `index.html` | Page, menus, importmap |
| `js/main.js` | Start; list of modules in loading order |
| `js/world.js`, `worker.js`, `tilemesh.js` | Load the city around the player in 512 m tiles |
| `js/player.js`, `physics.js`, `collide.js`, `followcam.js` | Hero, movement, collision, camera |
| `js/transit.js`, `trains.js`, `ride.js`, `bus.js`, `cab.js`, `ferry.js` | Public transport and riding |
| `js/drive.js`, `cars.js`, `trails.js`, `crowd.js` | Cars, their light trails, people |
| `data/` | The baked city, 66 MB in all; only nearby tiles are loaded |

## Credits

The city is built from New York City open data and MTA feeds, converted into the game's own format. Full credits and licences are in the pause menu and in [data/credits.json](data/credits.json) and [data/transit/credits.json](data/transit/credits.json).
