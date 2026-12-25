import { cleanStack } from './filter.js'

const FILES = {
  'tsconfig.json': 'TypeScript', 'go.mod': 'Go', 'Cargo.toml': 'Rust', 'pyproject.toml': 'Python', 'requirements.txt': 'Python',
  'manage.py': 'Django', Gemfile: 'Ruby', 'composer.json': 'PHP', artisan: 'Laravel', 'pom.xml': 'Java', 'build.gradle': 'Java',
  'build.gradle.kts': 'Kotlin', 'Package.swift': 'Swift', 'pubspec.yaml': 'Flutter', 'mix.exs': 'Elixir', 'deno.json': 'Deno',
  'main.tf': 'Terraform', 'build.zig': 'Zig', 'CMakeLists.txt': 'C++', 'package.json': 'Node.js',
}
const PACKAGES = {
  next: 'Next.js', react: 'React', vue: 'Vue', svelte: 'Svelte', '@angular/core': 'Angular', typescript: 'TypeScript',
  tailwindcss: 'Tailwind', pg: 'Postgres', mongodb: 'MongoDB', mongoose: 'MongoDB', redis: 'Redis',
}

/** Guesses the general stack from which well-known files exist. Runs on this computer only. */
export async function detectStack($) {
  const found = []
  for (const [file, name] of Object.entries(FILES)) {
    if (await $.fs.exists(file).catch(() => false)) found.push(name)
  }
  if (found.includes('Node.js')) {
    try {
      const pkg = JSON.parse(await $.fs.read('package.json'))
      const uses = { ...pkg.dependencies, ...pkg.devDependencies }
      const known = Object.keys(PACKAGES).filter((name) => Object.hasOwn(uses, name)).map((name) => PACKAGES[name])
      return cleanStack([...(known.includes('TypeScript') ? ['TypeScript'] : []), ...known, ...found])
    } catch {
      // An unreadable package.json is no reason to stop
    }
  }
  return cleanStack(found)
}
