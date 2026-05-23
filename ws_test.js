const WebSocket = require('ws');
const ws = new WebSocket('ws://localhost:3001');
ws.on('open', ()=>{ console.log('[ws_test] open'); ws.send(JSON.stringify({ type: 'client-test', time: new Date().toISOString() })); });
ws.on('message', (m)=>{ console.log('[ws_test] message:', m.toString()); });
ws.on('error', (e)=>{ console.error('[ws_test] error:', e.message); });
ws.on('close', ()=>{ console.log('[ws_test] closed'); });
setTimeout(()=>{ try{ ws.close(); }catch(e){} }, 8000);
