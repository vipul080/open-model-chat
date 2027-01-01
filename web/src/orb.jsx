import React from "react";

// The app's face: a small glowing sphere. It swirls only while the model works, so it also shows that something is happening.
export const Orb = ({ size = 32, live = false, className = "" }) => (
  <span aria-hidden="true" className={`orb ${live ? "orb-live" : ""} ${className}`} style={{ "--s": `${size}px` }}><i /><b /></span>
);
