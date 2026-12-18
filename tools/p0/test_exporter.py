import gzip,json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
from zipfile import ZipFile
from hashlib import sha256
LOCAL=Path(__file__).resolve().parent
ID='01a1f98d-0924-7438-b3ee-67d5f11bd2f8'
class TestExporter(unittest.TestCase):
 def setUp(self):
    self.temp=tempfile.TemporaryDirectory()
    self.addCleanup(self.temp.cleanup)
    self.home=Path(self.temp.name)
    self.env={**os.environ,'HOME':str(self.home)}
    self.base=self.home/'.local/share/inkwell-ai-lab'
    self.source=self.base/'duels'
    self.dest=self.base/'p0-private-export'
    self.entry=self.home/'daily.py'
    self.original=b'# BEGIN Inkwell Sparring daily\nprint("core success")\n'
    self.entry.write_bytes(self.original)
 def cli(self,*args,script='export_daily.py'):
    return subprocess.run([sys.executable,str(LOCAL/script),*map(str,args)],env=self.env,text=True,capture_output=True)
 def daily(self):
    return subprocess.run([sys.executable,str(self.entry)],env=self.env,text=True,capture_output=True)
 def pair(self, write_log=True, write_observer=True):
    (self.source/'gamelogs').mkdir(parents=True,exist_ok=True)
    (self.source/'observer').mkdir(parents=True,exist_ok=True)
    self.log=self.source/'gamelogs'/f'{ID}.logs.gz'
    self.report=self.source/'observer'/f'{ID}.json'
    if write_log: self.log.write_bytes(gzip.compress(b'fixture-not-user-data',mtime=0))
    if write_observer: self.report.write_bytes(b'{"test":true}')
 def status(self):
    return json.loads((self.dest/'last-status.json').read_bytes())
 def test_missing_sources_reject_install(self):
    r=self.cli('--connect-existing',self.entry)
    self.assertEqual(r.returncode,1)
    self.assertEqual(self.entry.read_bytes(),self.original)
    self.assertEqual(self.status()['status'],'failed')
    self.assertFalse((self.dest/'export_daily.py').exists())
 def test_no_complete_pairs_reject_install(self):
    self.pair(write_observer=False)
    r=self.cli('--connect-existing',self.entry)
    self.assertEqual(r.returncode,1)
    self.assertIn('nenhum par completo',r.stderr)
    self.assertEqual(self.entry.read_bytes(),self.original)
 def test_fresh_export_manifest_permissions_and_unchanged(self):
    self.pair()
    r=self.cli('--connect-existing',self.entry)
    self.assertEqual(r.returncode,0,r.stderr)
    self.assertEqual(self.status(),dict(status='updated',updated=1,available=1,unmatched=0,verified_archives=1,verified_pairs=1))
    self.assertEqual(self.dest.stat().st_mode&0o777,0o700)
    one,=list(self.dest.glob('*.zip'))
    self.assertEqual(one.stat().st_mode&0o777,0o600)
    with ZipFile(one) as z:
     manifest=json.loads(z.read('manifest.json'))[ID]
     for path in (self.log,self.report):
      rel=path.relative_to(self.source).as_posix()
      self.assertEqual(manifest[rel],sha256(path.read_bytes()).hexdigest())
      self.assertEqual(z.read(rel),path.read_bytes())
    r=self.daily()
    self.assertEqual(r.returncode,0,r.stderr)
    self.assertEqual(self.status()['status'],'unchanged')
    self.assertEqual(list(self.dest.glob('*.zip')),[one])
    self.report.write_bytes(b'{"test":2}')
    r=self.daily()
    self.assertEqual(r.returncode,0,r.stderr)
    self.assertEqual(self.status()['status'],'updated')
    self.assertEqual(len(list(self.dest.glob('*.zip'))),2)
 def test_failure_visible_keeps_main_daily_success(self):
    self.pair()
    self.assertEqual(self.cli('--connect-existing',self.entry).returncode,0)
    self.report.unlink()
    r=self.daily()
    self.assertEqual(r.returncode,0)
    self.assertIn('core success',r.stdout)
    self.assertIn('[Inkwell P0 export] FAILED: 1',r.stderr)
    self.assertEqual(self.status()['status'],'failed')
 def test_migrate_known_v1_once_and_keep_backup(self):
    self.pair()
    legacy = ("# Inkwell private incremental export v1\nif __name__ == '__main__':\n"
              "    import atexit, subprocess, sys\n"
              f"    atexit.register(subprocess.run, [sys.executable, {str(self.dest/'export_daily.py')!r}])\n")
    self.entry.write_bytes(legacy.encode()+self.original)
    before = self.entry.read_bytes()
    self.assertEqual(self.cli('--connect-existing',self.entry).returncode,0)
    installed=self.entry.read_bytes()
    self.assertNotIn(b'export v1',installed)
    self.assertEqual(installed.count(b'atexit.register'),1)
    self.assertEqual(self.cli('--connect-existing',self.entry).returncode,0)
    self.assertEqual(self.entry.read_bytes(),installed)
    self.assertIn(before,[p.read_bytes() for p in self.dest.glob('entry-*.bak')])
 def test_missing_archive_recovers_from_original(self):
    self.pair()
    self.assertEqual(self.cli().returncode,0)
    archive,=self.dest.glob("*.zip")
    archive.unlink()
    self.assertEqual(self.cli("--connect-existing",self.entry).returncode,0)
    self.assertTrue(archive.is_file())
    self.assertEqual(self.status()["verified_pairs"],1)
 def test_private_metadata_symlink_is_refused(self):
    self.pair()
    self.dest.mkdir(parents=True,mode=0o700)
    (self.dest/"lock").symlink_to(self.entry)
    self.assertEqual(self.cli().returncode,1)
    self.assertEqual(self.entry.read_bytes(),self.original)
 def test_corrupt_archive_fails_validation(self):
    self.pair()
    self.assertEqual(self.cli().returncode,0)
    next(self.dest.glob('*.zip')).write_bytes(b'bad archive')
    self.assertEqual(self.cli('--connect-existing',self.entry).returncode,1)
    self.assertEqual(self.entry.read_bytes(),self.original)
 def test_refuse_unrecognized_hook(self):
    self.pair()
    custom=self.original+b'\n# Inkwell private incremental export v1\n'
    self.entry.write_bytes(custom)
    r=self.cli('--connect-existing',self.entry)
    self.assertEqual(r.returncode,1)
    self.assertEqual(self.entry.read_bytes(),custom)
 def test_source_symlink_does_not_export(self):
    self.pair()
    (self.source/'observer').rename(self.source/'renamed')
    (self.source/'observer').symlink_to(self.source/'renamed',target_is_directory=True)
    self.assertEqual(self.cli('--connect-existing',self.entry).returncode,1)
    self.assertFalse(list(self.dest.glob('*.zip')))
if __name__ == "__main__": unittest.main(verbosity=2)
