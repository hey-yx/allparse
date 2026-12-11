import pkg from '../../package.json';

/** 统一运行时版本号：优先取镜像构建/容器注入的 APP_VERSION，回退 package.json */
export function getAppVersion(): string {
  const raw = (process.env.APP_VERSION ?? '').trim().replace(/^v/i, '');
  return raw || pkg.version;
}
