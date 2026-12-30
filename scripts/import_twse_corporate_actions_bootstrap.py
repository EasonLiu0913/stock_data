#!/usr/bin/env python3
"""One-time import of independently verified retrospective assessment evidence."""
import argparse
import datetime as dt
import hashlib
import json
import re
from pathlib import Path
from collect_twse_corporate_actions import DATA_DIR,write_atomic

def main():
    p=argparse.ArgumentParser();p.add_argument("assessment",type=Path);p.add_argument("--root",type=Path,required=True);a=p.parse_args()
    src=a.assessment
    preview=json.loads((src/"corporate_actions_preview.json").read_bytes())
    base=a.root/DATA_DIR
    if (base/"registry.json").exists():
        raise ValueError("never overwrite an existing registry")
    raw_index={}
    for r in (src/"raw").glob("*.json"):
        b=r.read_bytes()
        raw_index[hashlib.sha256(b).hexdigest()]=r
    sources={}
    for source in preview["sources"]:
        key=source["source_id"];r=raw_index.get(source.get("raw_sha256"));new=dict(source)
        if r:
            dest=base/"bootstrap"/"20261230"/"raw"/r.name
            write_atomic(dest,r.read_bytes(),immutable=True)
            new["raw_path"]=dest.relative_to(a.root).as_posix()
            new["observed_at"]=dt.datetime.fromtimestamp(r.stat().st_mtime,dt.timezone.utc).isoformat(timespec="milliseconds")
            new["availability_kind"]="retrospective_local_capture"
        else:
            if source.get("raw_sha256"):
                raise ValueError(f"missing raw source evidence: {key}")
            new["availability_kind"]="retrospective_manual_verification"
        new["announcement_at"]=None
        new["announcement_time_unknown"]=True
        sources[key]=new
    events=[]
    for e in preview["events"]:
        observations=[]
        for record in e["records"]:
            source=sources[record["source"]]
            values={k:v for k,v in record.items() if k not in ("source","stage","research_reference_formula","research_reference_error")}
            values.update(announcement_at=None,announcement_time_unknown=True)
            # Original notification time is unproven. We retain only actual
            # assessment observation time; never treat dates as PIT timestamps.
            observations.append(dict(source_id=record["source"],stage=record["stage"],values=values,
                        observed_at=source["observed_at"],source_url=source["url"],
                        evidence_path=source.get("raw_path"),evidence_sha256=source.get("raw_sha256"),
                        source_status=source["status"],availability_kind=source["availability_kind"]))
        events.append({k:e[k] for k in ("event_id","type","code","name","event_date_reported")}|dict(observations=sorted(observations,key=lambda r:r["observed_at"])))
    assert len(events)==len(set(e["event_id"] for e in events))==2252
    registry={"schema_version":1,"scope":"TWSE","events":events,
              "bootstrap_manifest":(base/"bootstrap"/"20261230"/"manifest.json").relative_to(a.root).as_posix()}
    write_atomic(base/"bootstrap"/"20261230"/"manifest.json",{
        "schema_version":1,"scope":"TWSE","kind":"retrospective_assessment_import",
        "note":"Not a contemporaneous historical receipt or daily production Action. Historical observed_at refers to actual later assessment evidence; no inferred announcement timestamps. Raw capture timestamps are retained from captured files; independently observed announcement fields have link evidence only.",
        "assessment_observed_at":preview["observed_at"],"event_count":len(events),
        "source_count":len(sources),"sources":list(sources.values()),"counts":preview["counts"],
        "counts_current_universe_at_assessment":preview["counts_current_universe"]
    },immutable=True)
    write_atomic(base/"registry.json",registry)
    print("Imported",len(events),"events",len(sources),"receipts",sum("raw_path" in s for s in sources.values()),"raw captures")

if __name__=="__main__":
    main()
