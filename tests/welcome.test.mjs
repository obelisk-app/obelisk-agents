import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WELCOME_DESTINATIONS, welcomeText, observeMembers } from '../lib/welcome.mjs';
const alice='11'.repeat(32), bob='22'.repeat(32);
const event=(group,at,id,members)=>({created_at:at,id,tags:[['d',group],...members.map(p=>['p',p])]});
test('welcome copy routes languages, introductions and feedback to the correct relays',()=>{
 const english=welcomeText(WELCOME_DESTINATIONS[0],alice);
 const spanish=welcomeText(WELCOME_DESTINATIONS[1],alice);
 assert.match(english,/Welcome to Obelisk/);assert.match(english,/#introductions/);assert.match(english,/8bff946997abcd60&relay=public.obelisk.ar/);assert.match(english,/improvements and bugs/);
 assert.match(spanish,/Bienvenido\/a a La Crypta/);assert.match(spanish,/#bienvenida/);assert.match(spanish,/4193b9a615c5f68a&relay=lacrypta-relay.obelisk.ar/);assert.match(spanish,/mejoras y errores/);
 assert.doesNotMatch(english,/lacrypta-relay/);assert.doesNotMatch(spanish,/relay=public.obelisk/);
});
test('baseline and per-relay history suppress existing members, replay, rejoining and cross-group duplicates',()=>{
 const state={known:[],versions:{}};
 observeMembers(state,event('first',1,'b',[alice])); // startup baseline
 assert.deepEqual(observeMembers(state,event('first',2,'a',[alice,bob])),[bob]);
 assert.deepEqual(observeMembers(state,event('second',3,'a',[bob])),[]);
 assert.deepEqual(observeMembers(state,event('first',1,'a',['33'.repeat(32)])),[]);
 observeMembers(state,event('first',4,'a',[]));
 assert.deepEqual(observeMembers(state,event('first',5,'a',[alice,bob])),[]);
 const restored=JSON.parse(JSON.stringify(state));
 assert.deepEqual(observeMembers(restored,event('first',5,'a',[alice,bob])),[]);
 const otherRelay={known:[],versions:{}};
 assert.deepEqual(observeMembers(otherRelay,event('first',6,'a',[bob])),[bob]);
});
