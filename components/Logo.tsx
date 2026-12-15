import React from 'react';

/** The AMINI shield, redrawn from the original logo as a vector so it stays sharp at any size. Takes the text colour. */
const Logo: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 256 292" fill="currentColor" className={className} aria-hidden="true">
    <path fillRule="evenodd" d="M128 4C163 30 203 43 250 49V128C250 203 198 258 128 288C58 258 6 203 6 128V49C53 43 93 30 128 4ZM128 27C95 48 62 59 26 64V128C26 191 68 237 128 265C188 237 230 191 230 128V64C194 59 161 48 128 27Z"/>
    <path fillRule="evenodd" d="M128 42L157 62L212 206C204 218 196 227 186 236L172 189H84L70 236C60 227 52 218 44 206L99 62ZM128 91A21 21 0 0 0 117 130L110 166H146L139 130A21 21 0 0 0 128 91Z"/>
    <path d="M40 76L86 69L53 172C44 158 40 144 40 128ZM216 76L170 69L203 172C212 158 216 144 216 128ZM92 201H164L170 226C157 236 143 244 128 250C113 244 99 236 86 226Z"/>
  </svg>
);

export default Logo;
