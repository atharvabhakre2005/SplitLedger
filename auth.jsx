import React, { useState } from 'react'
import { Layers, ArrowRight, Users, LockKeyhole } from 'lucide-react'

export function Access({ authenticate, busy, message, clear, demos }) {
  const [signup, toggle] = useState(false)
  const [id, select] = useState(2)
  function submit(e) {
    e.preventDefault()
    authenticate(signup ? '/register' : '/login', Object.fromEntries(new FormData(e.currentTarget)))
  }
  return (
    <main className="access">
      <strong className="brand">
        <Layers size={30} />
        SplitLedger
      </strong>
      <div className="accessGrid">
        <div className="welcome">
          <div className="eyebrow">SIMULATED INR WALLET</div>
          <h1>
            Share the bill.
            <br />
            Track every paisa.
          </h1>
          <p>
            Split expenses with friends, settle your share and inspect both sides of every payment.
          </p>
          <div className="orbit" aria-hidden="true">
            <svg viewBox="0 0 480 225" width="100%">
              <circle cx="245" cy="124" r="78" fill="#ff8854" />
              {Array.from({ length: 17 }, (_, i) => (
                <ellipse
                  key={i}
                  cx="240"
                  cy="120"
                  rx="205"
                  ry={31 + 3 * i}
                  transform={'rotate(' + (-28 + i * 1.55) + ' 240 120)'}
                  stroke="#fff1c7"
                  fill="none"
                  opacity=".74"
                />
              ))}
              <path
                fill="#fff7cd"
                d="M101 42q0 21 21 21-21 0-21 21 0-21-21-21 21 0 21-21M385 158q0 14 14 14-14 0-14 14 0-14-14-14 14 0 14-14"
              />
            </svg>
          </div>
        </div>
        <fieldset className="panel" disabled={busy}>
          <h2>{signup ? 'Create your wallet' : 'Sign in'}</h2>
          <p>
            {signup
              ? 'Start with ₹100 in simulated funds. Use a test password.'
              : 'Sign in to manage your wallet and shared expenses.'}
          </p>
          {message && <div role="alert">{message}</div>}
          <form onSubmit={submit} key={String(signup)}>
            {signup && (
              <label>
                Name
                <input
                  required
                  maxLength={40}
                  name="name"
                  autoComplete="name"
                  placeholder="Your display name"
                />
              </label>
            )}
            <label>
              Email
              <input
                required
                type="email"
                maxLength={254}
                name="email"
                autoComplete="email"
                placeholder="you@example.com"
              />
            </label>
            <label>
              Password
              <input
                required
                type="password"
                name="password"
                minLength={12}
                maxLength={128}
                autoComplete={signup ? 'new-password' : 'current-password'}
                placeholder="At least 12 characters"
              />
            </label>
            <button className="primary">
              {signup ? 'Create account' : 'Sign in'} <ArrowRight size={18} />
            </button>
          </form>
          <button
            className="link switch"
            onClick={() => {
              toggle(!signup)
              clear('')
            }}
          >
            {signup ? 'Already registered? Sign in' : 'Create an account'}
          </button>
          {!!demos.length && (
            <div className="demoBox">
              <div className="row">
                <Users size={18} />
                Explore with a sample account
              </div>
              <div className="row">
                <select
                  aria-label="Sample account"
                  value={id}
                  onChange={(e) => select(Number(e.target.value))}
                >
                  {demos.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                <button className="link" onClick={() => authenticate('/demo', { id })}>
                  Try it out <ArrowRight size={16} />
                </button>
              </div>
            </div>
          )}
        </fieldset>
      </div>
      <footer>
        <LockKeyhole size={15} /> Simulated INR · No real money
      </footer>
    </main>
  )
}