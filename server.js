const WebSocket = require('ws');
const http = require('http');

const PORT = 3000;

// Простой HTTP сервер (опционально, для отдачи инфы)
const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Slither LAN Server работает! Подключайтесь из game.html');
});

const wss = new WebSocket.Server({ server });

const WORLD_SIZE = 4000;
let ObjectPlayers = {};
let foods = [];
let nextFoodId = 0;

// Генерация начальной еды
for (let i = 0; i < 800; i++) {
    spawnFood();
}

function spawnFood(x, y, r, colorHue) {
    foods.push({
        id: nextFoodId++,
        x: x || (Math.random() - 0.5) * WORLD_SIZE,
        y: y || (Math.random() - 0.5) * WORLD_SIZE,
        r: r || (4 + Math.random() * 4),
        color: colorHue ? `hsl(${colorHue}, 100%, 60%)` : `hsl(${Math.random() * 360}, 100%, 60%)`
    });
}

function getDistance(x1, y1, x2, y2) {
    return Math.hypot(x2 - x1, y2 - y1);
}

wss.on('connection', (ws) => {
    const id = Math.random().toString(36).substring(2, 9);
    ws.id = id;

    ws.on('message', (msg) => {
        try {
            const data = JSON.parse(msg);
            if (data.type === 'join') {
                ObjectPlayers[id] = {
                    id: id,
                    name: data.name || 'Игрок',
                    angle: 0,
                    score: 75,
                    radius: 12,
                    colorHue: Math.random() * 360,
                    alive: true,
                    targetAngle: 0,
                    isBoosting: false,
                    segments: []
                };

                const startX = (Math.random() - 0.5) * (WORLD_SIZE / 2);
                const startY = (Math.random() - 0.5) * (WORLD_SIZE / 2);
                for (let i = 0; i < 15; i++) {
                    ObjectPlayers[id].segments.push({ x: startX, y: startY });
                }

                ws.send(JSON.stringify({ type: 'init', id: id }));

            } else if (data.type === 'input') {
                if (ObjectPlayers[id] && ObjectPlayers[id].alive) {
                    ObjectPlayers[id].targetAngle = data.angle;
                    ObjectPlayers[id].isBoosting = data.boost;
                }
            }
        } catch (e) {
            console.error('Message error:', e);
        }
    });

    ws.on('close', () => {
        if (ObjectPlayers[id]) {
            // Игрок вышел - превращаем в еду
            for (let i = 0; i < ObjectPlayers[id].segments.length; i += 2) {
                const seg = ObjectPlayers[id].segments[i];
                spawnFood(seg.x + (Math.random() - 0.5) * 20, seg.y + (Math.random() - 0.5) * 20, 5 + Math.random() * 7, ObjectPlayers[id].colorHue);
            }
            delete ObjectPlayers[id];
        }
    });
});

// Игровой цикл сервера (30 кадров в секунду)
setInterval(() => {
    const playerArray = Object.values(ObjectPlayers).filter(p => p.alive);

    // Движение игроков
    for (let p of playerArray) {
        let speed = 3;

        // Ускорение
        if (p.isBoosting && p.score > 50) {
            speed = 6;
            p.score -= 0.2; // Трата массы
            if (Math.random() < 0.2) {
                const tail = p.segments[p.segments.length - 1];
                spawnFood(tail.x, tail.y, 4, p.colorHue);
            }
        }

        // Поворот
        const angleDiff = p.targetAngle - p.angle;
        let normalizedDiff = Math.atan2(Math.sin(angleDiff), Math.cos(angleDiff));
        p.angle += normalizedDiff * 0.1;

        const head = p.segments[0];
        const nx = head.x + Math.cos(p.angle) * speed;
        const ny = head.y + Math.sin(p.angle) * speed;

        // Границы мира
        if (nx < -WORLD_SIZE / 2 || nx > WORLD_SIZE / 2 || ny < -WORLD_SIZE / 2 || ny > WORLD_SIZE / 2) {
            p.alive = false;
            continue;
        }

        p.segments.unshift({ x: nx, y: ny });

        // Корректировка длины
        const targetLen = Math.floor(p.score / 5);
        while (p.segments.length > targetLen) {
            p.segments.pop();
        }

        p.radius = 10 + Math.min(p.score / 500, 15);
    }

    // Проверка поедания еды
    for (let p of playerArray) {
        if (!p.alive) continue;
        const head = p.segments[0];
        for (let i = foods.length - 1; i >= 0; i--) {
            const f = foods[i];
            if (getDistance(head.x, head.y, f.x, f.y) < p.radius + f.r) {
                p.score += f.r;
                foods.splice(i, 1);
            }
        }
    }

    // Респавн еды для баланса
    while (foods.length < 800) {
        spawnFood();
    }

    // Проверка столкновений (голова к телу)
    for (let i = 0; i < playerArray.length; i++) {
        const p1 = playerArray[i];
        if (!p1.alive) continue;

        for (let j = 0; j < playerArray.length; j++) {
            if (i === j) continue; // Не врезаемся сами в себя
            const p2 = playerArray[j];
            if (!p2.alive) continue;

            for (let k = 0; k < p2.segments.length; k += 2) { // +=2 для производительности
                const seg = p2.segments[k];
                if (getDistance(p1.segments[0].x, p1.segments[0].y, seg.x, seg.y) < p1.radius + p2.radius * 0.8) {
                    p1.alive = false;
                    break;
                }
            }
        }
    }

    // Обработка смертей
    for (let p of Object.values(ObjectPlayers)) {
        if (!p.alive) {
            // Превращаем в еду
            for (let i = 0; i < p.segments.length; i += 2) {
                const seg = p.segments[i];
                spawnFood(seg.x + (Math.random() - 0.5) * 20, seg.y + (Math.random() - 0.5) * 20, 5 + Math.random() * 7, p.colorHue);
            }

            // Уведомляем клиента о смерти
            wss.clients.forEach(c => {
                if (c.id === p.id && c.readyState === WebSocket.OPEN) {
                    c.send(JSON.stringify({ type: 'death' }));
                }
            });
            delete ObjectPlayers[p.id];
        }
    }

    // Отправка состояния всем клиентам
    const state = {
        type: 'state',
        snakes: Object.values(ObjectPlayers).map(p => ({
            id: p.id,
            name: p.name,
            segments: p.segments,
            radius: p.radius,
            colorHue: p.colorHue,
            score: p.score,
            alive: p.alive,
            angle: p.angle
        })),
        foods: foods
    };

    const stateMsg = JSON.stringify(state);
    wss.clients.forEach(c => {
        if (c.readyState === WebSocket.OPEN) {
            c.send(stateMsg);
        }
    });

}, 1000 / 30); // 30 FPS

server.listen(PORT, '0.0.0.0', () => {
    console.log(`=========================================`);
    console.log(`Сервер Slither запущен!`);
    console.log(`Порт: ${PORT}`);
    console.log(`=========================================`);
});
