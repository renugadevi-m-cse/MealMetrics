import React from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 36, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#1B4D34" />
      <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" stroke="#2D6A4F" strokeWidth="1.5" />
      {/* Serving bowl arc representing canteen food & zero-waste balance */}
      <path
        d="M14 36C14 45.389 22.059 53 32 53C41.941 53 50 45.389 50 36H14Z"
        fill="#FAF8F3"
      />
      {/* Ascending analytics demand bars */}
      <rect x="21" y="26" width="5" height="8" rx="1.75" fill="#5EEAD4" />
      <rect x="29.5" y="20" width="5" height="14" rx="1.75" fill="#14B8A6" />
      <rect x="38" y="14" width="5" height="20" rx="1.75" fill="#F97316" />
      {/* Sustainability leaf accent */}
      <path
        d="M16 27C16 20.2 21.6 14.5 28 14.5C26.4 20.4 21.8 25.3 16 27Z"
        fill="#FB923C"
      />
    </svg>
  );
};
