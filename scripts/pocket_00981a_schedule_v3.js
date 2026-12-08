'use strict';
const {resolveScheduledCollectionDate}=require('./resolve_scheduled_collection_date');
const {resolveTarget}=require('./pocket_00981a_freshness');
const {getTradingDayStatus}=require('./lib/twse_trading_day');
const slots=[
 ['47 10 * * 0,1,2,3,4',1303],['47 12 * * 0,1,2,3,4',1183],
 ['47 14 * * 0,1,2,3,4',1063],['47 16 * * 0,1,2,3,4',943],
 ['47 18 * * 0,1,2,3,4',823],['47 20 * * 0,1,2,3,4',703],
 ['47 22 * * 0,1,2,3,4',583],['47 0 * * 1,2,3,4,5',463],
 ['30 8 * * 1,2,3,4,5',0],['49 9 * * 1,2,3,4,5',0],['0 11 * * 1,2,3,4,5',0],
 ['30 2 * * 1,2,3,4,5',360],['30 4 * * 1,2,3,4,5',240],
 ['30 6 * * 1,2,3,4,5',120],['30 13 * * 1,2,3,4,5',0],
 ['30 15 * * 1,2,3,4,5',0],['30 17 * * 1,2,3,4,5',0,4]
].map(([schedule,advance,boundary=0])=>({schedule,advance,boundary}));
function resolveScheduledTarget({schedule,createdAt,now=Date.now()}){
 const slot=slots.find(s=>s.schedule===schedule);
 if(!slot)throw Error('Unmapped Pocket schedule: '+schedule);
 const created=new Date(createdAt);
 if(!Number.isFinite(created.getTime())||!Number.isFinite(now)||now<created.getTime())throw Error('Invalid run timing');
 const a=resolveScheduledCollectionDate({schedule,policy:'same_trade_date',scheduleAdvanceMinutes:slot.advance,dayBoundaryHour:slot.boundary,now:created});
 if(now<Date.parse(a.intended_collection_at_utc))return 'WAITING_DATA';
 const trading=getTradingDayStatus(a.target_date);
 if(!trading.calendarCovered)throw Error('TWSE calendar uncovered: '+a.target_date);
 if(!trading.isTradingDay)return 'WAITING_DATA';
 return resolveTarget({createdAt:a.intended_collection_at_utc,override:a.target_date});
}
module.exports={slots,resolveScheduledTarget};
