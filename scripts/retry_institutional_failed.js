#!/usr/bin/env node
'use strict';
// Daily retries use the same exchange source, date gate and receipts as the main round.
const path=require('node:path');
const {target}=require('./crawl_institutional_data');
const {run}=require('./build_twse_institutional_daily');
if(require.main===module){try{console.log(JSON.stringify(run(path.resolve(__dirname,'..'),target(process.argv.slice(2)))));}catch(error){console.error(error.stack||error.message);process.exitCode=1;}}
