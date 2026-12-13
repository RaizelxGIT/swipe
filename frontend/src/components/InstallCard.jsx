import { useState } from 'react';
import { acceptInstall, resetInstall, useInstall } from '../install.js';
import Icon from './Icons.jsx';

const ShareIcon = () => <svg className="shareico" viewBox="0 0 24 24" width="18" height="18" aria-label="Share" role="img"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

// The install button for the profile page. Unlike the pop-up banner it is always here, and it always tells you what to do:
// one tap where the browser allows it, otherwise the exact steps for this device.
export default function InstallCard() {
  const { canInstall, ios, installed } = useInstall();
  const [help, setHelp] = useState(false);
  const android = /android/i.test(navigator.userAgent);
  return (
    <section className="panel installcard" aria-labelledby="insth">
      <div className="ic">
        <img src="/icons/icon-192.png" alt="" width="52" height="52" />
        <div>
          <h2 id="insth">{installed ? 'Swipe is installed' : 'Install the Swipe app'}</h2>
          <p className="note">{installed ? 'You’re using the installed app on this device.' : 'Your tickets one tap away from your home screen, full screen, and they open even with no signal.'}</p>
        </div>
      </div>
      {installed ? null : canInstall ? (
        <button className="btn block" type="button" onClick={acceptInstall}><Icon name="download" />Install app</button>
      ) : ios ? (
        <ol className="steps">
          <li>Open this page in <strong>Safari</strong>.</li>
          <li>Tap the Share button <ShareIcon /> at the bottom of the screen.</li>
          <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        </ol>
      ) : (
        <>
          <button className="btn block" type="button" onClick={() => setHelp(!help)} aria-expanded={help}><Icon name="download" />{help ? 'Hide steps' : 'How to install'}</button>
          {help ? (
            <ol className="steps">
              {android
                ? <><li>Tap the <strong>⋮</strong> menu at the top right of your browser.</li><li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li></>
                : <><li>Look for the install icon at the right end of the address bar, or open the browser menu.</li><li>Choose <strong>Install Swipe</strong> (Chrome, Edge) or <strong>Add to Dock</strong> (Safari).</li></>}
              <li>Don’t see it? Make sure you’re using Chrome, Edge or Safari, not a browser built into another app.</li>
            </ol>
          ) : null}
        </>
      )}
      {installed ? null : (
        <p className="hint" style={{ marginTop: 12 }}>
          Says it’s installed but you can’t find it, or an install got stuck? Open Swipe from your home screen or app list if it’s there. If not,{' '}
          <button className="linkbtn" type="button" style={{ minHeight: 0, display: 'inline', textDecoration: 'underline' }} onClick={() => { if (confirm('This removes Swipe’s offline copy from this browser (your account and tickets are safe) and reloads the page so you can try installing again. Continue?')) resetInstall(); }}>reset and try again</button>.
        </p>
      )}
    </section>
  );
}
