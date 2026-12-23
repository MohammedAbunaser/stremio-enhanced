"""Migration must preserve pre-existing native settings and restore binary fonts once."""
import os,json,subprocess,base64
from pathlib import Path
assert 'SE_TEST_HOME' in os.environ
exe=Path('target')/os.getenv('BUILD','debug')/'stremio-enhanced'
def migrate(data,verify=False):
    completed=subprocess.run([str(exe),'--verify-profile' if verify else '--import-profile'],
        input=json.dumps(data),text=True,capture_output=True,timeout=10)
    assert completed.returncode==0 and 'PROFILE' in completed.stdout,(completed.returncode,completed.stderr[-420:])
    return json.loads(completed.stdout.split('PROFILE ')[-1])
font={'name':'الخط','family':'StremioImported-synthetic','bytes':base64.b64encode(bytes(range(256))*2000).decode()}
old={'settings':{'existing':'native','stremio_enhanced_settings_v1':json.dumps({'integrations':{'tmdbApiKey':'dummy'}})},'fonts':[]}
legacy={'settings':{'existing':'other','library':'sample'},'fonts':[font]}
assert migrate(old)['written']==2
assert migrate(legacy)['written']==1
assert migrate(legacy)['written']==0
both={'settings':{**legacy['settings'],**old['settings']},'fonts':[font]}
summary=migrate(both,True)
assert summary['matching']==3 and summary['fonts']==1 and summary['integrations']==1,summary
print('Restart verified. Existing values preserved, missing entries and font restored.')
