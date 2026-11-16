"""Restore the pinned source snapshots into a new local directory."""
from pathlib import Path
import tarfile, json, hashlib, os

HERE=Path(__file__).resolve().parent
DEST=HERE.parent/'qmk-source'

def safe_member(member, destination):
    member=tarfile.data_filter(member,destination)
    if member is not None and os.name=='nt':
        member=member.replace(name=member.name.replace('/',os.sep),linkname=member.linkname.replace('/',os.sep))
    return member

def main():
    if DEST.exists():raise SystemExit('qmk-source already exists; choose a fresh checkout instead.')
    rows=json.loads((HERE/'archives.json').read_text(encoding='utf-8'))
    # Verify all archives before writing any files.
    for row in rows:
        path=HERE/row['file']
        if hashlib.sha256(path.read_bytes()).hexdigest()!=row['sha256']:
            raise SystemExit('Archive hash mismatch: '+row['file'])
    DEST.mkdir()
    for row in rows:
        target=DEST/row['destination'];target.mkdir(parents=True,exist_ok=True)
        with tarfile.open(HERE/row['file']) as archive:
            # Extended-length paths also work under long Windows checkout paths.
            output='\\\\?\\'+str(target.resolve()) if os.name=='nt' else str(target)
            archive.extractall(output,filter=safe_member)
    print('Restored pinned sources. No compilation or flashing performed.')

if __name__=='__main__':main()
