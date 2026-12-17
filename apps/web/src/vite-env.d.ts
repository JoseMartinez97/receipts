/// <reference types="vite/client" />

declare module "*.csv.gz?url" {
  const src: string;
  export default src;
}
