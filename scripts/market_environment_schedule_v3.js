'use strict';
// Compatibility entry point for the environment workflow and existing imports.
const {bands:advances,environmentSlots:slots,resolveSlot,main}=require('./preopen_schedule_v4');
function resolveEnvironment(options){return resolveSlot({...options,slots});}
if(require.main===module)main(slots).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={slots,advances,resolveEnvironment};
