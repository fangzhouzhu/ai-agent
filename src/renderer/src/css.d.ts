declare module "*.module.css" {
  const classes: { [className: string]: string };
  export default classes;
}

declare module "*.svg" {
  const url: string;
  export default url;
}
