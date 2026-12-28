'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const nodes=new Map();const ctx={document:{getElementById(id){if(!nodes.has(id))nodes.set(id,{});return nodes.get(id)}},ResizeObserver:class{observe(){}},fetch:()=>new Promise(()=>{}),console};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/industry-heatmap.js'),'utf8'),ctx);
const evaluate=s=>vm.runInContext(s,ctx);
test('all group metrics use whole market denominator and unknown returns excluded',()=>{let g=evaluate(`stats({id:'x',name:'x',members:['A','B','C']},{rows:{A:[100,5,1,2,10,100,2],B:[30,null,1,2,20,200,1]},previous_amounts:{A:50,B:150,C:50},total:1000,previous_total:1000})`);assert.equal(g.amount,300);assert.equal(g.share,30);assert.equal(g.shift,5);assert.equal(g.breadth,100);assert.equal(g.valid,1);assert.equal(g.rows,2);assert.equal(g.ratio,1.5);});
test('squarified cells preserve proportional area and fit in bounds',()=>{const rs=evaluate(`squarify([{weight:60},{weight:25},{weight:10},{weight:5},{weight:0}],600,250)`);assert.equal(rs.length,4);for(const r of rs){assert.ok(Math.abs(r.w*r.h-r.weight/100*600*250)<1e-7);assert.ok(r.x>=0&&r.y>=0&&r.x+r.w<=600+1e-7&&r.y+r.h<=250+1e-7)}});
test('unavailable market or previous group has no share delta',()=>{let g=evaluate(`stats({members:['A']},{rows:{A:[null,null,null,null,10,100,null]},previous_amounts:{},total:1000,previous_total:1000})`);assert.equal(g.shift,null);assert.equal(g.avg,null);assert.equal(g.breadth,null);});
