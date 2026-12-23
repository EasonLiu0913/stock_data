#!/usr/bin/env node
'use strict';
const {sourcePlan,daily,t86Path}=require('./build_dealer_active_dashboard');
function needsRefresh(plan,date){
 const present=new Set(plan.paths);
 const ready=plan.dates.includes(date)&&present.has(daily.price(date))&&['dealer','foreign','trust'].every(key=>present.has(daily[key](date))||present.has(t86Path(date)));
 return {target_date:date,ready,needs_refresh:ready&&!plan.unchanged};
}
if(require.main===module)console.log(JSON.stringify(needsRefresh(sourcePlan(),process.argv[2])));
module.exports={needsRefresh};
