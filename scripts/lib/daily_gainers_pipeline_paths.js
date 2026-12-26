'use strict';
const BASE = 'data_daily_gain_over_5';

function expectedPaths(date, previous) {
  return {
    facts: `${BASE}/analysis-facts/${date}.json`,
    list: `${BASE}/${date}.json`,
    current_sma: `data_fubon/fubon_${date}_sma.json`,
    previous_sma: `data_fubon/fubon_${previous}_sma.json`,
    margin: `data_twse_margin_balance/${date}_twse_margin_balance.csv`,
    broker_details: `data_fubon_broker_details/fubon_${date}_券商分點進出明細.json`,
    mi_index: `data_twse_mi_index/${date}_twse_mi_index.json`,
    foreign: `data_twse_foreign_investors/${date}_twse_foreign_investors.json`,
    investment_trust: `data_twse_investment_trust/${date}_twse_investment_trust.json`,
    dealer: `data_twse_dealers/${date}_twse_dealers.json`,
  };
}

function dateFiles(date) {
  return {
    receipt: `${BASE}/verification/official-numeric/${date}.json`,
    news: `${BASE}/analysis-news/${date}.json`,
    pending: `research_pending/daily-gainers-ai/${date}.json`,
    ai: `${BASE}/analysis-ai/${date}.json`,
    unified: `${BASE}/analysis/${date}.json`,
    market: `${BASE}/market-summary/${date}.json`,
  };
}

module.exports={expectedPaths,dateFiles};
