import os
import shutil

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(BASE, 'web')
SRC = os.path.expanduser('~/projects/hub-amp-temp-web')

PAGES = {
    'index.html': '/',
    'login.html': '/login',
    'units.html': '/units',
    'unit_form.html': '/units/add',
    'departments.html': '/departments',
    'department_form.html': '/departments/add',
    'machines.html': '/machines',
    'machine_form.html': '/machines/add',
    'devices.html': '/devices',
    'device_form.html': '/devices/add',
    'readings.html': '/readings',
    'reading_form.html': '/readings/add',
    'reports.html': '/reports',
    'users.html': '/users',
    'user_form.html': '/users/add',
    'settings.html': '/settings',
    'technicians.html': '/technicians',
    'technician_form.html': '/technicians/add',
    'templates.html': '/templates',
    'template_form.html': '/templates/add',
}

SHELL = '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#0b1224">
<title>Hub Amp-Temp</title>
</head>
<body>
<div id="boot" style="min-height:100vh;background:#06131F;color:#fff;display:flex;align-items:center;justify-content:center;font-family:Inter,Arial,sans-serif;font-size:15px">Loading…</div>
<script>
(function () {
  var route = ROUTE_PLACEHOLDER;
  if (route === 'AUTO') route = location.pathname + location.search;
  var key = 'amp_page_' + route;
  fetch('/api/page?route=' + encodeURIComponent(route), { credentials: 'include' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
    .then(function (html) {
      try { localStorage.setItem(key, html); } catch (e) {}
      document.open(); document.write(html); document.close();
    })
    .catch(function () {
      var cached = null;
      try { cached = localStorage.getItem(key); } catch (e) {}
      if (cached) { document.open(); document.write(cached); document.close(); }
      else { var b = document.getElementById('boot'); if (b) b.textContent = 'Connection lost — retrying…'; }
    });
})();
</script>
</body>
</html>
'''

if os.path.isdir(WEB):
    shutil.rmtree(WEB)
os.makedirs(os.path.join(WEB, 'static'))

for name, route in PAGES.items():
    with open(os.path.join(WEB, name), 'w', encoding='utf-8') as f:
        f.write(SHELL.replace('ROUTE_PLACEHOLDER', "'" + route + "'"))
with open(os.path.join(WEB, 'detail.html'), 'w', encoding='utf-8') as f:
    f.write(SHELL.replace('ROUTE_PLACEHOLDER', "'AUTO'"))

shutil.copytree(os.path.join(SRC, 'static'), os.path.join(WEB, 'static'), dirs_exist_ok=True)
logo = os.path.join(BASE, 'tools', 'assets', 'logo.png')
if os.path.isfile(logo):
    shutil.copyfile(logo, os.path.join(WEB, 'appicon.png'))
print('web pages ready:', len(os.listdir(WEB)))
