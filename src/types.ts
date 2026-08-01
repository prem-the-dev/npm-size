export interface PackageSize {
  name: string;
  bytes: number;
}

export interface ScanResult {
  packages: PackageSize[];
  totalBytes: number;
}
