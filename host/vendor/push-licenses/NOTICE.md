License files of the packages Push to iPhone uses, pinned in host/requirements-push.txt.
The files are unchanged copies.

cryptography 51.0.1 (Apache-2.0 OR BSD-3-Clause)
Source: https://files.pythonhosted.org/packages/e5/a7/3c9b78fd33e9c264b88fb9233dba784eb3516c892386b404f93e4cb5c68b/cryptography-51.0.1.tar.gz
SHA-256: 1f763c5bcb70bd3edcf94ba085ea576de3e1f8ca77703b7c06838a67762d7483
Files: LICENSE, LICENSE.APACHE, LICENSE.BSD, saved here as cryptography-LICENSE, cryptography-LICENSE.APACHE and cryptography-LICENSE.BSD.
The Mac desktop app uses the wheel cryptography-51.0.1-cp311-abi3-macosx_11_0_arm64.whl
(SHA-256: bd30acaa76c9f3a0037cb2a9250558bf207b98b9fc97dc1322654986f8a789c2). Its license files are the
same bytes as the ones above. That wheel links in two more things, which its own bill of materials lists:
- OpenSSL 4.1.1 (Apache-2.0, the text in cryptography-LICENSE.APACHE), built statically.
  cryptography-openssl.sbom.json is that wheel's sboms/sbom.json, unchanged.
- The Rust crates of cryptography's extension module, all under permissive licenses (MIT, Apache-2.0,
  BSD-3-Clause, Unicode-3.0, Apache-2.0 WITH LLVM-exception; self_cell is used under Apache-2.0 of
  its Apache-2.0 OR GPL-2.0-only choice). cryptography-rust.cyclonedx.json is that wheel's
  sboms/cryptography-rust.cyclonedx.json, unchanged, with each crate's name, version and license.

cffi 2.1.1 (MIT-0)
Source: https://files.pythonhosted.org/packages/9e/ef/008a1939e372c06329a3fce4279c02f328488f3526744906eeec3da7ad5f/cffi-2.1.1.tar.gz
SHA-256: dd31f52ea1086513bb9df30f8fcee9b8918323ae067a3d5b78bc826a000712be
Files: LICENSE and AUTHORS, saved here as cffi-LICENSE and cffi-AUTHORS.

pycparser 3.12 (BSD-3-Clause)
Source: https://files.pythonhosted.org/packages/cb/27/eeb9f307bf07060f3d9f9aa0fb8c15b01bdfded0a941e4b2719c7f94cacd/pycparser-3.12.tar.gz
SHA-256: f03387877eab82ce01bbdfd0ba7252ee55a90b1c708d5129e2ce915475cf1db6
File: LICENSE, saved here as pycparser-LICENSE.
