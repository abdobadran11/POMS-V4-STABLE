POMS V4 | Windows x64

Offline installation
1. Run POMS-V4-Windows-x64-Setup.exe as an administrator.
2. Open the POMS V4 desktop shortcut and create the first administrator locally.
3. The POMSV4 and POMSV4PostgreSQL services start automatically. The local
   address is http://localhost:3000. Internet-dependent links such as WhatsApp
   require a connection.
4. Logs and office data are under %ProgramData%\POMS-V4. Uninstall keeps that
   directory. An initial installation starts with an empty database.
5. If the installer requests a restart, restart Windows and rerun it.

Remote access for employees
1. Create a remotely managed Cloudflare Tunnel for your domain. Configure a
   Cloudflare Access self-hosted application for the chosen hostname and
   allow only authorized staff. Disable caching for that hostname.
2. Add the hostname to the tunnel with service http://127.0.0.1:3000.
3. From an elevated Windows PowerShell on the office PC, run
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Program Files\POMS V4\scripts\Enable-Remote.ps1"
   Enter the hostname and connector token when prompted.
4. Test the HTTPS URL on a separate device. Confirm Cloudflare Access
   prompts for authorization and that authorized staff can log into POMS.
   Local operation continues while the internet connection is down.

Cloudflare documentation
https://developers.cloudflare.com/tunnel/get-started/
https://developers.cloudflare.com/cloudflare-one/setup/secure-private-apps/private-web-app/
